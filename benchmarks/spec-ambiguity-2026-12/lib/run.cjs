'use strict';
// Week 1 runner. Real CLIs when they are on PATH. No substitute model.
// A parsed call is kept. A crash, a timeout, or a reply that is not the required JSON
// is not scored. The same command continues from the calls that parsed.
const fs = require('fs');
const path = require('path');
const { SEATS, BASELINE_PROVIDER, BASELINE_MODEL, JUDGE_PROVIDER, JUDGE_MODEL, SETUPS } = require('./pins.cjs');
const { interpretPrompt, extractPrompt, directPrompt, judgePrompt, shufflePlans, seedFrom } = require('./prompts.cjs');
const { parsePlan, parseQuestions, parseJudge } = require('./parse.cjs');
const { scoreSetup, emptyQuestions } = require('./score.cjs');
const { loadDataset } = require('./dataset.cjs');
const { preflight } = require('./preflight.cjs');
const { runCall } = require('./run-call.cjs');
const { writeSummary } = require('./summarize.cjs');

const BENCH = path.join(__dirname, '..');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function parsedFile(dir) {
  const file = path.join(dir, 'parsed.json');
  if (!fs.existsSync(file)) return null;
  try { return readJson(file); } catch { return null; }
}

function logCall(issueDir, row) {
  fs.appendFileSync(path.join(issueDir, 'calls.jsonl'), JSON.stringify(row) + '\n');
}

async function ensureParsed(spec, parse) {
  const existing = parsedFile(spec.dir);
  if (existing && existing.ok) return existing.value;
  let text;
  let meta;
  try {
    const result = await runCall(spec);
    text = result.text;
    meta = result.meta;
  } catch (err) {
    const message = String(err && err.message || err);
    writeJson(path.join(spec.dir, 'call-error.json'), { error: message });
    throw new Error(`${spec.name} failed: ${message}`);
  }
  logCall(spec.issueDir, {
    name: spec.name,
    provider: spec.provider,
    model: spec.model,
    duration_ms: meta.duration_ms,
    usage: meta.usage
  });
  try {
    const value = parse(text);
    writeJson(path.join(spec.dir, 'parsed.json'), { ok: true, value });
    return value;
  } catch (err) {
    writeJson(path.join(spec.dir, 'parsed.json'), { ok: false, error: String(err.message || err) });
    throw new Error(`${spec.name} reply did not parse (${err.message}). The raw reply is in ${spec.dir}.`);
  }
}

function planOrder(plans, seed, dir) {
  const orderFile = path.join(dir, 'order.json');
  if (fs.existsSync(orderFile)) {
    const saved = readJson(orderFile);
    return saved.indexes.map(index => plans[index]);
  }
  const shuffled = shufflePlans(plans, seed);
  writeJson(orderFile, {
    indexes: shuffled.map(item => item.index),
    sources: shuffled.map(item => plans[item.index].source)
  });
  return shuffled.map(item => item.plan);
}

async function scoreFromQuestions(issue, setup, questions, dir, issueDir) {
  const scorePath = path.join(dir, 'score.json');
  if (fs.existsSync(scorePath)) {
    const existing = readJson(scorePath);
    if (existing.status === 'OK') return existing;
  }
  let score;
  if (!questions.length) {
    score = emptyQuestions(issue.gold_questions);
  } else {
    const judgeDir = path.join(dir, 'judge');
    const judged = await ensureParsed({
      provider: JUDGE_PROVIDER,
      model: JUDGE_MODEL,
      prompt: judgePrompt(issue, issue.gold_questions, questions),
      dir: judgeDir,
      name: `${issue.id}-${setup}-judge`,
      issueDir
    }, parseJudge);
    score = scoreSetup(issue.gold_questions, questions, judged);
  }
  writeJson(scorePath, score);
  return score;
}

async function runInterpret(issue, dir, name, provider, model, issueDir) {
  return ensureParsed({
    provider,
    model,
    prompt: interpretPrompt(issue),
    dir,
    name,
    issueDir
  }, parsePlan);
}

async function runCouncil(issue, root) {
  const dir = path.join(root, issue.id, 'council');
  const scorePath = path.join(dir, 'score.json');
  if (fs.existsSync(scorePath) && readJson(scorePath).status === 'OK') return;
  const readers = [
    { source: 'opus', provider: 'claude-code', model: 'opus' },
    { source: 'gemini', provider: 'antigravity', model: 'gemini-4-neon-high' },
    { source: 'grok', provider: 'grok-cli', model: 'grok-4.7' }
  ];
  const plans = await Promise.all(readers.map(async reader => {
    const value = await runInterpret(
      issue,
      path.join(dir, `interpret-${reader.source}`),
      `${issue.id}-council-${reader.source}`,
      reader.provider,
      reader.model,
      path.join(root, issue.id)
    );
    return { source: reader.source, ...value };
  }));
  const extractDir = path.join(dir, 'extract');
  const ordered = planOrder(plans, seedFrom(`${issue.id}:council`), extractDir);
  const extracted = await ensureParsed({
    provider: BASELINE_PROVIDER,
    model: BASELINE_MODEL,
    prompt: extractPrompt(ordered),
    dir: extractDir,
    name: `${issue.id}-council-extract`,
    issueDir: path.join(root, issue.id)
  }, parseQuestions);
  await scoreFromQuestions(issue, 'council', extracted, dir, path.join(root, issue.id));
}

async function runSelf(issue, root) {
  const dir = path.join(root, issue.id, 'self_consistency');
  const scorePath = path.join(dir, 'score.json');
  if (fs.existsSync(scorePath) && readJson(scorePath).status === 'OK') return;
  const plans = [];
  for (let i = 1; i <= 3; i++) {
    const value = await runInterpret(
      issue,
      path.join(dir, `interpret-${i}`),
      `${issue.id}-self-${i}`,
      BASELINE_PROVIDER,
      BASELINE_MODEL,
      path.join(root, issue.id)
    );
    plans.push({ source: `sample-${i}`, ...value });
  }
  const extractDir = path.join(dir, 'extract');
  const ordered = planOrder(plans, seedFrom(`${issue.id}:self`), extractDir);
  const extracted = await ensureParsed({
    provider: BASELINE_PROVIDER,
    model: BASELINE_MODEL,
    prompt: extractPrompt(ordered),
    dir: extractDir,
    name: `${issue.id}-self-extract`,
    issueDir: path.join(root, issue.id)
  }, parseQuestions);
  await scoreFromQuestions(issue, 'self_consistency', extracted, dir, path.join(root, issue.id));
}

async function runDirect(issue, root) {
  const dir = path.join(root, issue.id, 'direct');
  const scorePath = path.join(dir, 'score.json');
  if (fs.existsSync(scorePath) && readJson(scorePath).status === 'OK') return;
  const extracted = await ensureParsed({
    provider: BASELINE_PROVIDER,
    model: BASELINE_MODEL,
    prompt: directPrompt(issue),
    dir: path.join(dir, 'ask'),
    name: `${issue.id}-direct`,
    issueDir: path.join(root, issue.id)
  }, parseQuestions);
  await scoreFromQuestions(issue, 'direct', extracted, dir, path.join(root, issue.id));
}

async function main() {
  const root = path.join(process.env.BENCH_ROOT || path.join(process.env.HOME || '', 'oc-spec-ambiguity'), 'results');
  fs.mkdirSync(root, { recursive: true });
  const dataset = loadDataset();
  if (!dataset.all.length) throw new Error(`no issues in ${dataset.file}`);
  const report = await preflight({ timeoutSeconds: Number(process.env.PREFLIGHT_TIMEOUT || 90) });
  writeJson(path.join(root, 'preflight.json'), {
    at: new Date().toISOString(),
    ok: report.ok,
    seats: SEATS,
    baseline: { provider: BASELINE_PROVIDER, model: BASELINE_MODEL },
    judge: { provider: JUDGE_PROVIDER, model: JUDGE_MODEL },
    rows: report.rows
  });
  console.log(report.table);
  if (!report.ok) {
    console.error(`STOP: a pinned model is not available. ${report.error}`);
    console.error('Nothing was substituted. Fix the CLI sign-in or the model id, then run the same command.');
    process.exit(1);
  }
  if (process.env.PREFLIGHT_ONLY === '1') {
    console.log('Preflight confirmed opus, gemini-4-neon-high, and grok-4.7. No issue was sent.');
    return;
  }
  const runners = { council: runCouncil, self_consistency: runSelf, direct: runDirect };
  for (const issue of dataset.issues) {
    if (!Array.isArray(issue.gold_questions) || !issue.gold_questions.length) {
      throw new Error(`${issue.id} has no gold questions`);
    }
    console.log(`-- ${issue.id} ${issue.repo}#${issue.issue_number}`);
    for (const setup of SETUPS) {
      console.log(`   ${setup}`);
      await runners[setup](issue, root);
    }
  }
  writeSummary({ resultsDir: root, datasetFile: dataset.file, benchDir: BENCH });
}

main().catch(err => {
  console.error(String(err && err.stack || err));
  process.exit(1);
});
