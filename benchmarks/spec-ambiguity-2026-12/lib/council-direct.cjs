'use strict';
// Setup (d): each pin answers the same direct prompt. Lists are unioned.
// Setup (c) is read, never rewritten. Opus is not called again when its saved
// inputs are byte-identical to the call this file would make.
const fs = require('fs');
const path = require('path');
const { directPrompt, judgePrompt } = require('./prompts.cjs');
const { parseQuestions, parseJudge } = require('./parse.cjs');
const { scoreSetup, emptyQuestions, pct } = require('./score.cjs');
const { runCall } = require('./run-call.cjs');
const { unionQuestions, addedBeyondOpus } = require('./union.cjs');
const { BASELINE_PROVIDER, BASELINE_MODEL, JUDGE_PROVIDER, JUDGE_MODEL } = require('./pins.cjs');

const GAP = 0.10;
const SETUP = 'council_direct';
const READERS = [
  { source: 'opus', provider: 'claude-code', model: 'opus' },
  { source: 'gemini', provider: 'antigravity', model: 'gemini-4-neon-high' },
  { source: 'grok', provider: 'grok-cli', model: 'grok-4.7' }
];

// Ashkan reported the Week 1 run as 360 calls finishing in 7 hours 18 minutes.
// Used only when this checkout has no meta.json durations to average.
const REPORTED_WEEK1 = { calls: 360, wall_ms: (7 * 60 * 60 + 18 * 60) * 1000 };

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function fileEqualsString(file, text) {
  if (!fs.existsSync(file)) return false;
  return fs.readFileSync(file).equals(Buffer.from(String(text), 'utf8'));
}

function readOkScore(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const score = readJson(file);
    if (score.status !== 'OK' || typeof score.recall !== 'number' || typeof score.noise !== 'number') return null;
    return score;
  } catch {
    return null;
  }
}

function parsedValue(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = readJson(file);
    if (!parsed.ok || !Array.isArray(parsed.value)) return null;
    return parsed.value;
  } catch {
    return null;
  }
}

function seatDir(resultsDir, issue, source) {
  return path.join(resultsDir, issue.id, SETUP, source);
}

function directDir(resultsDir, issue) {
  return path.join(resultsDir, issue.id, 'direct');
}

function opusInputsMatch(issue, resultsDir) {
  const savedPrompt = path.join(directDir(resultsDir, issue), 'ask', 'prompt.md');
  const prompt = directPrompt(issue);
  if (!fileEqualsString(savedPrompt, prompt)) return null;
  const metaFile = path.join(directDir(resultsDir, issue), 'ask', 'meta.json');
  if (!fs.existsSync(metaFile)) return null;
  let meta;
  try { meta = readJson(metaFile); } catch { return null; }
  if (!meta || meta.provider !== BASELINE_PROVIDER || meta.model !== BASELINE_MODEL) return null;
  const questions = parsedValue(path.join(directDir(resultsDir, issue), 'ask', 'parsed.json'));
  if (!questions) return null;
  return { prompt, questions };
}

function opusJudgeMatches(issue, resultsDir, questions) {
  if (!questions.length) return { empty: true };
  const prompt = judgePrompt(issue, issue.gold_questions, questions);
  const judgeDir = path.join(directDir(resultsDir, issue), 'judge');
  if (!fileEqualsString(path.join(judgeDir, 'prompt.md'), prompt)) return null;
  const metaFile = path.join(judgeDir, 'meta.json');
  if (!fs.existsSync(metaFile)) return null;
  let meta;
  try { meta = readJson(metaFile); } catch { return null; }
  if (!meta || meta.provider !== JUDGE_PROVIDER || meta.model !== JUDGE_MODEL) return null;
  const judgedFile = path.join(judgeDir, 'parsed.json');
  if (!fs.existsSync(judgedFile)) return null;
  let judged;
  try { judged = readJson(judgedFile); } catch { return null; }
  if (!judged || !judged.ok) return null;
  return { empty: false, prompt, judged: judged.value };
}

function classifyAsk(issue, resultsDir, source) {
  const dir = seatDir(resultsDir, issue, source);
  const cached = parsedValue(path.join(dir, 'ask', 'parsed.json'));
  if (cached) return { action: 'cached', questions: cached };
  if (source === 'opus') {
    const reused = opusInputsMatch(issue, resultsDir);
    if (reused) return { action: 'reuse', questions: reused.questions };
  }
  return { action: 'call', questions: null };
}

function classifyJudge(issue, resultsDir, source, questions) {
  const score = readOkScore(path.join(seatDir(resultsDir, issue, source), 'score.json'));
  if (score) return { action: 'cached' };
  if (!questions) return { action: 'conditional' };
  if (!questions.length) return { action: 'skip-empty' };
  if (source === 'opus') {
    const reused = opusJudgeMatches(issue, resultsDir, questions);
    if (reused && !reused.empty) return { action: 'reuse' };
  }
  return { action: 'call' };
}

function classifyIssue(issue, resultsDir) {
  const asks = {};
  for (const reader of READERS) asks[reader.source] = classifyAsk(issue, resultsDir, reader.source);
  const judges = {};
  for (const reader of READERS) judges[reader.source] = classifyJudge(issue, resultsDir, reader.source, asks[reader.source].questions);
  const known = READERS.every(reader => Array.isArray(asks[reader.source].questions));
  let mergedQuestions = null;
  if (known) mergedQuestions = unionQuestions(READERS.map(reader => asks[reader.source].questions));
  const merged = classifyJudge(issue, resultsDir, 'merged', mergedQuestions);
  return { asks, judges, merged, mergedQuestions };
}

function planCalls(issues, resultsDir, { probes = true } = {}) {
  const plan = {
    issues: issues.length,
    probes: probes ? 3 : 0,
    reuseAsks: 0,
    reuseJudges: 0,
    listCalls: 0,
    judgeCalls: 0,
    conditionalJudges: 0,
    listSlots: 0,
    geminiListCalls: 0,
    grokListCalls: 0
  };
  for (const issue of issues) {
    const classified = classifyIssue(issue, resultsDir);
    let geminiCall = false;
    let grokCall = false;
    for (const reader of READERS) {
      const ask = classified.asks[reader.source];
      if (ask.action === 'call') {
        plan.listCalls += 1;
        if (reader.source === 'gemini') { plan.geminiListCalls += 1; geminiCall = true; }
        if (reader.source === 'grok') { plan.grokListCalls += 1; grokCall = true; }
      } else if (ask.action === 'reuse') plan.reuseAsks += 1;
      const judge = classified.judges[reader.source];
      if (judge.action === 'call') plan.judgeCalls += 1;
      else if (judge.action === 'conditional') plan.conditionalJudges += 1;
      else if (judge.action === 'reuse') plan.reuseJudges += 1;
    }
    if (geminiCall || grokCall) plan.listSlots += 1;
    if (classified.merged.action === 'call') plan.judgeCalls += 1;
    else if (classified.merged.action === 'conditional') plan.conditionalJudges += 1;
    else if (classified.merged.action === 'reuse') plan.reuseJudges += 1;
  }
  plan.maxIssueCalls = plan.listCalls + plan.judgeCalls + plan.conditionalJudges;
  plan.maxWithProbes = plan.maxIssueCalls + plan.probes;
  return plan;
}

function recordedDurations(resultsDir) {
  const by = {};
  let n = 0;
  let sum = 0;
  if (!resultsDir || !fs.existsSync(resultsDir)) return { n, sum, by };
  const stack = [resultsDir];
  while (stack.length) {
    const dir = stack.pop();
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.isDirectory()) stack.push(full);
      else if (name === 'meta.json') {
        let meta;
        try { meta = readJson(full); } catch { continue; }
        const ms = Number(meta.duration_ms);
        if (!Number.isFinite(ms) || ms < 0) continue;
        n += 1;
        sum += ms;
        const key = meta.provider || 'unknown';
        if (!by[key]) by[key] = { n: 0, sum: 0 };
        by[key].n += 1;
        by[key].sum += ms;
      }
    }
  }
  return { n, sum, by };
}

function meanOf(row, fallback) {
  if (row && row.n) return row.sum / row.n;
  return fallback;
}

function estimateWallMs(plan, durations) {
  const judges = plan.judgeCalls + plan.conditionalJudges;
  const slots = plan.listSlots;
  if (durations && durations.n > 0) {
    const overall = durations.sum / durations.n;
    const opus = meanOf(durations.by['claude-code'], overall);
    const gemini = meanOf(durations.by.antigravity, overall);
    const grok = meanOf(durations.by['grok-cli'], overall);
    const both = Math.min(plan.geminiListCalls, plan.grokListCalls);
    const geminiOnly = plan.geminiListCalls - both;
    const grokOnly = plan.grokListCalls - both;
    const listMs = both * Math.max(gemini, grok) + geminiOnly * gemini + grokOnly * grok;
    return {
      ms: listMs + judges * opus,
      source: 'meta.json',
      calls: durations.n,
      per_call_ms: overall
    };
  }
  const per = REPORTED_WEEK1.wall_ms / REPORTED_WEEK1.calls;
  return {
    ms: (slots + judges) * per,
    source: 'reported-week1',
    calls: REPORTED_WEEK1.calls,
    per_call_ms: per
  };
}

function formatDuration(ms) {
  const total = Math.round(Number(ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.round((total % 3600) / 60);
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function planText(plan, durations) {
  const wall = estimateWallMs(plan, durations);
  const lines = [
    'Council-direct call plan',
    `Issues: ${plan.issues}`,
    `Reused without calling: ${plan.reuseAsks + plan.reuseJudges} (opus lists ${plan.reuseAsks}, opus judges ${plan.reuseJudges})`,
    `Lists to call: ${plan.listCalls}`,
    `Judges to call: ${plan.judgeCalls}`,
    `Judges only if that list is non-empty: ${plan.conditionalJudges}`,
    `Preflight probes: ${plan.probes}`,
    `Model calls this launch: at most ${plan.maxWithProbes}`
  ];
  if (wall.source === 'meta.json') {
    lines.push(`Wall-time estimate: ${formatDuration(wall.ms)} from ${wall.calls} recorded call durations (mean ${(wall.per_call_ms / 1000).toFixed(1)}s). List calls for Gemini and Grok on the same issue overlap. Judges are serial.`);
  } else {
    lines.push(`Wall-time estimate: ${formatDuration(wall.ms)}. No meta.json timings in this checkout. The Week 1 run was reported as ${REPORTED_WEEK1.calls} calls in 7h 18m (${(wall.per_call_ms / 1000).toFixed(1)}s each). List calls for Gemini and Grok on the same issue overlap. Judges are serial.`);
  }
  return lines.join('\n');
}

function logCall(issueDir, row) {
  fs.mkdirSync(issueDir, { recursive: true });
  fs.appendFileSync(path.join(issueDir, 'calls.jsonl'), JSON.stringify(row) + '\n');
}

async function ensureParsed(spec, parse) {
  const file = path.join(spec.dir, 'parsed.json');
  const existing = parsedValue(file);
  if (existing) return existing;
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
    writeJson(file, { ok: true, value });
    return value;
  } catch (err) {
    writeJson(file, { ok: false, error: String(err.message || err) });
    throw new Error(`${spec.name} reply did not parse (${err.message}). The raw reply is in ${spec.dir}.`);
  }
}

function writeReusedAsk(issue, resultsDir, questions) {
  const dir = path.join(seatDir(resultsDir, issue, 'opus'), 'ask');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'prompt.md'), directPrompt(issue));
  writeJson(path.join(dir, 'parsed.json'), { ok: true, value: questions });
  writeJson(path.join(dir, 'reused.json'), {
    from: path.join(issue.id, 'direct', 'ask'),
    reason: 'prompt.md bytes, provider, and model match setup (c)'
  });
}

async function resolveAsk(issue, resultsDir, source) {
  const classified = classifyAsk(issue, resultsDir, source);
  if (classified.action === 'cached' || classified.action === 'reuse') {
    if (classified.action === 'reuse') writeReusedAsk(issue, resultsDir, classified.questions);
    return classified.questions;
  }
  const reader = READERS.find(item => item.source === source);
  const issueDir = path.join(resultsDir, issue.id, SETUP);
  return ensureParsed({
    provider: reader.provider,
    model: reader.model,
    prompt: directPrompt(issue),
    dir: path.join(seatDir(resultsDir, issue, source), 'ask'),
    name: `${issue.id}-council-direct-${source}`,
    issueDir
  }, parseQuestions);
}

function writeScore(issue, resultsDir, source, score) {
  writeJson(path.join(seatDir(resultsDir, issue, source), 'score.json'), score);
}

async function resolveScore(issue, resultsDir, source, questions) {
  const dir = seatDir(resultsDir, issue, source);
  const existing = readOkScore(path.join(dir, 'score.json'));
  if (existing) return existing;
  if (!questions.length) {
    const score = emptyQuestions(issue.gold_questions);
    writeScore(issue, resultsDir, source, score);
    return score;
  }
  if (source === 'opus') {
    const reused = opusJudgeMatches(issue, resultsDir, questions);
    if (reused && !reused.empty) {
      try {
        const score = scoreSetup(issue.gold_questions, questions, reused.judged);
        score.reused_from = 'direct';
        writeScore(issue, resultsDir, source, score);
        writeJson(path.join(dir, 'judge', 'reused.json'), {
          from: path.join(issue.id, 'direct', 'judge'),
          reason: 'judge prompt bytes, provider, and model match setup (c)'
        });
        return score;
      } catch {
        // The saved judge reply does not score. Call the judge again.
      }
    }
  }
  const issueDir = path.join(resultsDir, issue.id, SETUP);
  const judged = await ensureParsed({
    provider: JUDGE_PROVIDER,
    model: JUDGE_MODEL,
    prompt: judgePrompt(issue, issue.gold_questions, questions),
    dir: path.join(dir, 'judge'),
    name: `${issue.id}-council-direct-${source}-judge`,
    issueDir
  }, parseJudge);
  const score = scoreSetup(issue.gold_questions, questions, judged);
  writeScore(issue, resultsDir, source, score);
  return score;
}

async function runIssue(issue, resultsDir) {
  const opus = await resolveAsk(issue, resultsDir, 'opus');
  const [gemini, grok] = await Promise.all([
    resolveAsk(issue, resultsDir, 'gemini'),
    resolveAsk(issue, resultsDir, 'grok')
  ]);
  await resolveScore(issue, resultsDir, 'opus', opus);
  await resolveScore(issue, resultsDir, 'gemini', gemini);
  await resolveScore(issue, resultsDir, 'grok', grok);
  const merged = unionQuestions([opus, gemini, grok]);
  writeJson(path.join(seatDir(resultsDir, issue, 'merged'), 'questions.json'), {
    questions: merged,
    order: ['opus', 'gemini', 'grok'],
    dedupe: 'whitespace-collapsed case-sensitive union; first copy kept'
  });
  await resolveScore(issue, resultsDir, 'merged', merged);
}

function macro(scores) {
  if (!scores.length || scores.some(score => !score)) return null;
  const mean = key => scores.reduce((sum, score) => sum + score[key], 0) / scores.length;
  return {
    n: scores.length,
    recall: mean('recall'),
    noise: mean('noise'),
    avg_questions: mean('generated'),
    gold: scores.reduce((sum, score) => sum + score.gold, 0),
    matched: scores.reduce((sum, score) => sum + score.matched, 0),
    generated: scores.reduce((sum, score) => sum + score.generated, 0),
    irrelevant: scores.reduce((sum, score) => sum + score.irrelevant, 0)
  };
}

function councilDirectGate(directCouncil, direct) {
  const recallGap = directCouncil.recall - direct.recall;
  const recallOk = recallGap + 1e-9 >= GAP;
  const noiseOk = directCouncil.noise <= direct.noise + 1e-9;
  return {
    pass: Boolean(recallOk && noiseOk),
    recall_only_pass: Boolean(recallOk),
    recall_gap: recallGap,
    recall_ok: recallOk,
    noise_ok: noiseOk,
    margin: GAP
  };
}

const SETUP_FILES = {
  council: ['council', 'score.json'],
  self_consistency: ['self_consistency', 'score.json'],
  direct: ['direct', 'score.json'],
  council_direct: [SETUP, 'merged', 'score.json'],
  opus: [SETUP, 'opus', 'score.json'],
  gemini: [SETUP, 'gemini', 'score.json'],
  grok: [SETUP, 'grok', 'score.json']
};

function scoresFor(resultsDir, issues, key) {
  const rel = SETUP_FILES[key];
  return issues.map(issue => readOkScore(path.join(resultsDir, issue.id, ...rel)));
}

function cell(row) {
  if (!row) return '| missing | missing | missing | missing |';
  return `| ${pct(row.recall)} | ${pct(row.noise)} | ${row.avg_questions.toFixed(2)} | ${row.n} |`;
}

function writeCouncilDirectSummary({ resultsDir, issues }) {
  const labels = [
    ['council', '(a) council'],
    ['self_consistency', '(b) one model × 3'],
    ['direct', '(c) one model, list ambiguities'],
    ['council_direct', '(d) council direct']
  ];
  const rows = {};
  for (const [key] of labels) rows[key] = macro(scoresFor(resultsDir, issues, key));
  const solos = {
    opus: macro(scoresFor(resultsDir, issues, 'opus')),
    gemini: macro(scoresFor(resultsDir, issues, 'gemini')),
    grok: macro(scoresFor(resultsDir, issues, 'grok'))
  };
  const lines = [
    '# Council-direct results',
    '',
    'Setups (a), (b), and (c) are read from the finished Week 1 files. This command does not call them again. A missing file is shown as missing.',
    ''
  ];
  lines.push('| Setup | Recall | Noise rate | Avg questions/issue | n |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  for (const [key, label] of labels) {
    lines.push(`| ${label} ${cell(rows[key])}`);
  }
  lines.push('');
  const complete = Boolean(rows.direct && rows.council_direct);
  let decision = null;
  if (complete) {
    decision = councilDirectGate(rows.council_direct, rows.direct);
    lines.push(`Council-direct gate: **${decision.pass ? 'PASS' : 'FAIL'}**`);
    lines.push(`Recall gap (d) − (c): ${(decision.recall_gap * 100).toFixed(1)} percentage points. The margin is 10. Noise is ${decision.noise_ok ? 'not higher' : 'higher'} than (c).`);
    lines.push(`Council-direct gate without the noise condition: **${decision.recall_only_pass ? 'PASS' : 'FAIL'}**`);
    lines.push('');
    lines.push('Counts (micro, all issues pooled):');
    lines.push('');
    lines.push('| Setup | Gold matched | Gold | Irrelevant | Generated |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const [key, label] of labels) {
      const row = rows[key];
      if (!row) {
        lines.push(`| ${label} | missing | missing | missing | missing |`);
      } else {
        lines.push(`| ${label} | ${row.matched} | ${row.gold} | ${row.irrelevant} | ${row.generated} |`);
      }
    }
    lines.push('');
  } else {
    lines.push('Council-direct gate: missing');
    lines.push('Council-direct gate without the noise condition: missing');
    lines.push('');
    lines.push('The gate is reported when every issue has an OK score for (c) and for the merged (d) list.');
    lines.push('');
  }
  lines.push('## Solo lists inside (d)');
  lines.push('');
  lines.push('| Model | Recall | Noise rate | Avg questions/issue | n |');
  lines.push('| --- | ---: | ---: | ---: | ---: |');
  lines.push(`| opus ${cell(solos.opus)}`);
  lines.push(`| gemini-4-neon-high ${cell(solos.gemini)}`);
  lines.push(`| grok-4.7 ${cell(solos.grok)}`);
  lines.push('');
  const opusReuse = issues.filter(issue => fs.existsSync(path.join(seatDir(resultsDir, issue, 'opus'), 'ask', 'reused.json'))).length;
  if (opusReuse === issues.length && issues.length) {
    lines.push('Opus solo in (d) was not called again: each saved setup (c) prompt.md is byte-identical to the direct prompt, and the provider and model match.');
  } else if (opusReuse) {
    lines.push(`Opus solo was reused for ${opusReuse} of ${issues.length} issues, where the saved setup (c) inputs were byte-identical. The other issues were called.`);
  } else {
    lines.push('Opus solo was called in (d). No issue had a byte-identical setup (c) call to reuse.');
  }
  lines.push('');
  const opusScores = scoresFor(resultsDir, issues, 'opus');
  const geminiScores = scoresFor(resultsDir, issues, 'gemini');
  const grokScores = scoresFor(resultsDir, issues, 'grok');
  const solosComplete = opusScores.every(Boolean) && geminiScores.every(Boolean) && grokScores.every(Boolean);
  if (!solosComplete) {
    lines.push('Gold items Gemini and Grok add beyond opus: missing');
  } else {
    const totals = { gemini: 0, grok: 0, either: 0 };
    issues.forEach((issue, i) => {
      const added = addedBeyondOpus(opusScores[i], geminiScores[i], grokScores[i]);
      totals.gemini += added.gemini;
      totals.grok += added.grok;
      totals.either += added.either;
    });
    lines.push(`Gold items Gemini matches that Opus does not: ${totals.gemini}`);
    lines.push(`Gold items Grok matches that Opus does not: ${totals.grok}`);
    lines.push(`Gold items either Gemini or Grok matches that Opus does not: ${totals.either}`);
  }
  lines.push('');
  lines.push('This file is generated by lib/council-direct.cjs. Do not edit scores by hand.');
  lines.push('');
  const summary = lines.join('\n');
  const benchRoot = path.dirname(resultsDir);
  fs.mkdirSync(benchRoot, { recursive: true });
  fs.writeFileSync(path.join(benchRoot, 'council-direct-summary.md'), summary);
  if (decision) writeJson(path.join(resultsDir, 'council-direct-gate.json'), decision);
  return { summary, decision, rows, solos };
}

module.exports = {
  SETUP,
  READERS,
  REPORTED_WEEK1,
  classifyIssue,
  planCalls,
  planText,
  recordedDurations,
  estimateWallMs,
  formatDuration,
  runIssue,
  writeCouncilDirectSummary,
  councilDirectGate,
  macro
};
