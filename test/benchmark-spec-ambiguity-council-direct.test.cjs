// Setup (d). Scripted CLIs only. No model is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BENCH = path.join(__dirname, '..', 'benchmarks', 'spec-ambiguity-2026-12');
const { unionQuestions, addedBeyondOpus } = require(path.join(BENCH, 'lib', 'union.cjs'));
const { scoreSetup } = require(path.join(BENCH, 'lib', 'score.cjs'));
const { directPrompt, judgePrompt } = require(path.join(BENCH, 'lib', 'prompts.cjs'));
const {
  planCalls,
  planText,
  councilDirectGate,
  writeCouncilDirectSummary,
  estimateWallMs,
  formatDuration
} = require(path.join(BENCH, 'lib', 'council-direct.cjs'));

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('the union keeps the first exact string and does not collapse case', () => {
  const merged = unionQuestions([
    ['Should empty input return null or throw?', '  Alpha?  '],
    ['Should empty input return null or throw?', 'Beta?'],
    ['beta?', 'Gamma?']
  ]);
  assert.deepEqual(merged, [
    'Should empty input return null or throw?',
    'Alpha?',
    'Beta?',
    'beta?',
    'Gamma?'
  ]);
});

test('added gold counts questions the other models match and opus does not', () => {
  const detail = (ids) => ({
    gold_detail: ['G1', 'G2', 'G3'].map(id => ({ id, matched: ids.includes(id) }))
  });
  const added = addedBeyondOpus(detail(['G1']), detail(['G1', 'G2']), detail(['G3']));
  assert.equal(added.gemini, 1);
  assert.equal(added.grok, 1);
  assert.equal(added.either, 2);
  const overlap = addedBeyondOpus(detail(['G1']), detail(['G2']), detail(['G2']));
  assert.equal(overlap.either, 1);
});

test('the council-direct gate needs 10 points over (c) and noise that is not higher', () => {
  const row = (recall, noise) => ({ recall, noise });
  const pass = councilDirectGate(row(0.8, 0.2), row(0.7, 0.2));
  assert.equal(pass.pass, true);
  assert.equal(pass.recall_only_pass, true);
  const noisy = councilDirectGate(row(0.9, 0.31), row(0.5, 0.3));
  assert.equal(noisy.pass, false);
  assert.equal(noisy.noise_ok, false);
  assert.equal(noisy.recall_only_pass, true);
  const short = councilDirectGate(row(0.79, 0.1), row(0.7, 0.2));
  assert.equal(short.pass, false);
  assert.equal(short.recall_only_pass, false);
});

test('a missing setup stays missing and does not become a zero', () => {
  const dir = tmp('spec-missing-');
  const results = path.join(dir, 'results');
  fs.mkdirSync(results);
  const issues = [{ id: '01', gold_questions: [{ question: 'Q?' }] }];
  const written = writeCouncilDirectSummary({ resultsDir: results, issues });
  assert.match(written.summary, /\| \(a\) council \| missing \| missing \| missing \| missing \|/);
  assert.match(written.summary, /\| \(d\) council direct \| missing \| missing \| missing \| missing \|/);
  assert.match(written.summary, /Council-direct gate: missing/);
  assert.equal(written.decision, null);
  assert.doesNotMatch(written.summary, /\| \(a\) council \| 0\.0%/);
});

function issueFixture() {
  return {
    id: '01',
    repo: 'example/example',
    issue_number: 1,
    url: 'https://example.test/issues/1',
    title: 'Empty input',
    body: 'Decide what empty input does and how long the list may be.',
    issue_text: '# Empty input\n\nDecide what empty input does and how long the list may be. The current text does not say.',
    gold_questions: [
      {
        question: 'Should empty input return null or throw?',
        comment_url: 'https://example.test/issues/1#issuecomment-1'
      },
      {
        question: 'Should the list cap be 10 or 100?',
        comment_url: 'https://example.test/issues/1#issuecomment-2'
      }
    ]
  };
}

function seedDirect(results, issue, { prompt } = {}) {
  const ask = path.join(results, issue.id, 'direct', 'ask');
  const judge = path.join(results, issue.id, 'direct', 'judge');
  fs.mkdirSync(ask, { recursive: true });
  fs.mkdirSync(judge, { recursive: true });
  const questions = ['Should empty input return null or throw?'];
  const askPrompt = prompt || directPrompt(issue);
  fs.writeFileSync(path.join(ask, 'prompt.md'), askPrompt);
  fs.writeFileSync(path.join(ask, 'meta.json'), JSON.stringify({
    provider: 'claude-code', model: 'opus', name: `${issue.id}-direct`, duration_ms: 1000
  }));
  fs.writeFileSync(path.join(ask, 'parsed.json'), JSON.stringify({ ok: true, value: questions }));
  const judged = {
    gold: [
      { id: 'G1', matched: true, evidence: questions[0] },
      { id: 'G2', matched: false, evidence: '' }
    ],
    generated: [{ id: 'Q1', irrelevant: false, reason: 'open' }]
  };
  fs.writeFileSync(path.join(judge, 'prompt.md'), judgePrompt(issue, issue.gold_questions, questions));
  fs.writeFileSync(path.join(judge, 'meta.json'), JSON.stringify({
    provider: 'claude-code', model: 'opus', name: `${issue.id}-direct-judge`, duration_ms: 1000
  }));
  fs.writeFileSync(path.join(judge, 'parsed.json'), JSON.stringify({ ok: true, value: judged }));
  const score = scoreSetup(issue.gold_questions, questions, judged);
  fs.writeFileSync(path.join(results, issue.id, 'direct', 'score.json'), JSON.stringify(score));
  return { askPrompt, questions, score };
}

test('a byte-identical setup (c) call is reused, and a changed byte is called', () => {
  const dir = tmp('spec-plan-');
  const results = path.join(dir, 'results');
  const issue = issueFixture();
  seedDirect(results, issue);
  const reused = planCalls([issue], results, { probes: true });
  assert.equal(reused.reuseAsks, 1);
  assert.equal(reused.reuseJudges, 1);
  assert.equal(reused.listCalls, 2);
  assert.equal(reused.conditionalJudges, 3);
  assert.equal(reused.maxWithProbes, 8);
  assert.equal(reused.opusListCalls, 0);
  const text = planText(reused, { n: 0, sum: 0, by: {} });
  assert.match(text, /Model calls this launch: at most 8/);
  assert.match(text, /Wall time is unknown/);
  assert.doesNotMatch(text, /\d+h /);

  const askPrompt = fs.readFileSync(path.join(results, '01', 'direct', 'ask', 'prompt.md'));
  fs.writeFileSync(path.join(results, '01', 'direct', 'ask', 'prompt.md'), Buffer.concat([askPrompt, Buffer.from(' ')]));
  const called = planCalls([issue], results, { probes: false });
  assert.equal(called.reuseAsks, 0);
  assert.equal(called.listCalls, 3);
  assert.equal(called.opusListCalls, 1);
  assert.equal(called.maxWithProbes, 7);
});

test('thirty issues with a reusable opus list are at most 153 calls', () => {
  const issues = [];
  for (let i = 1; i <= 30; i++) issues.push({ id: String(i).padStart(2, '0') });
  const dir = tmp('spec-30-');
  const results = path.join(dir, 'results');
  const sample = issueFixture();
  for (const issue of issues) {
    const full = { ...sample, id: issue.id };
    seedDirect(results, full);
  }
  const plan = planCalls(issues.map(issue => ({ ...sample, id: issue.id })), results, { probes: true });
  assert.equal(plan.reuseAsks, 30);
  assert.equal(plan.reuseJudges, 30);
  assert.equal(plan.listCalls, 60);
  assert.equal(plan.conditionalJudges, 90);
  assert.equal(plan.maxIssueCalls, 150);
  assert.equal(plan.opusListCalls, 0);
  assert.equal(plan.maxWithProbes, 153);
});

test('thirty issues with no reused opus list are at most 213 calls', () => {
  const sample = issueFixture();
  const issues = [];
  for (let i = 1; i <= 30; i++) issues.push({ ...sample, id: String(i).padStart(2, '0') });
  const plan = planCalls(issues, tmp('spec-none-'), { probes: true });
  assert.equal(plan.reuseAsks, 0);
  assert.equal(plan.opusListCalls, 30);
  assert.equal(plan.listCalls, 90);
  assert.equal(plan.conditionalJudges, 120);
  assert.equal(plan.maxIssueCalls, 210);
  assert.equal(plan.maxWithProbes, 213);
});

test('the wall-time estimate uses recorded durations and is unknown without them', () => {
  const missing = estimateWallMs(
    { opusListCalls: 30, judgeCalls: 0, conditionalJudges: 90, geminiListCalls: 30, grokListCalls: 30 },
    { n: 0, sum: 0, by: {} }
  );
  assert.equal(missing, null);
  const text = planText({
    issues: 30,
    reuseAsks: 0,
    reuseJudges: 0,
    listCalls: 90,
    opusListCalls: 30,
    judgeCalls: 0,
    conditionalJudges: 120,
    probes: 3,
    maxWithProbes: 213
  }, { n: 0, sum: 0, by: {} });
  assert.match(text, /Model calls this launch: at most 213/);
  assert.match(text, /Wall time is unknown/);
  assert.doesNotMatch(text, /\d+h |\d+m from/);
  const measured = estimateWallMs(
    { opusListCalls: 10, judgeCalls: 0, conditionalJudges: 90, geminiListCalls: 30, grokListCalls: 30 },
    {
      n: 4,
      sum: 40000,
      by: {
        'claude-code': { n: 2, sum: 20000 },
        antigravity: { n: 1, sum: 30000 },
        'grok-cli': { n: 1, sum: 10000 }
      }
    }
  );
  assert.equal(measured.source, 'meta.json');
  assert.equal(measured.calls, 4);
  assert.equal(measured.per_call_ms, 10000);
  assert.equal(measured.ms, 10 * 10000 + 30 * 30000 + 90 * 10000);
  const shown = planText({
    issues: 30,
    reuseAsks: 0,
    reuseJudges: 0,
    listCalls: 70,
    opusListCalls: 10,
    judgeCalls: 0,
    conditionalJudges: 90,
    geminiListCalls: 30,
    grokListCalls: 30,
    probes: 3,
    maxWithProbes: 163
  }, {
    n: 4,
    sum: 40000,
    by: {
      'claude-code': { n: 2, sum: 20000 },
      antigravity: { n: 1, sum: 30000 },
      'grok-cli': { n: 1, sum: 10000 }
    }
  });
  assert.match(shown, /from 4 meta.json files \(mean 10\.0s per call\)/);
});

test('formatDuration rounds to minutes before splitting hours', () => {
  assert.equal(formatDuration(90 * 1000), '2m');
  assert.equal(formatDuration(59.6 * 60 * 1000), '1h 00m');
  assert.equal(formatDuration((60 + 59.6) * 60 * 1000), '2h 00m');
  assert.doesNotMatch(formatDuration((60 + 59.6) * 60 * 1000), /60m/);
});

function writeMocks(bin) {
  const claude = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('claude 0'); process.exit(0); }
if (args[0] === 'models') { console.log('opus\\nsonnet'); process.exit(0); }
let stdin = '';
process.stdin.on('data', d => { stdin += d; });
process.stdin.on('end', () => {
  if (stdin.includes('Reply with the single word: PONG') || args.includes('PONG')) {
    process.stdout.write(JSON.stringify({ model: 'claude-opus-5-5', result: 'PONG' }));
    return;
  }
  const log = process.env.MOCK_LOG;
  if (stdin.includes('List the ambiguities')) {
    if (log) fs.appendFileSync(log, 'CALL claude ask\\n');
    process.stdout.write(JSON.stringify({ model: 'claude-opus-5-5', result: JSON.stringify({ questions: ['Should empty input return null or throw?'] }), total_cost_usd: 0.01 }));
    return;
  }
  if (log) fs.appendFileSync(log, 'CALL claude judge\\n');
  const generated = [];
  for (const line of stdin.split(/\\n/)) {
    const m = line.match(/^Q\\d+\\.\\s+(.*)$/);
    if (m) generated.push(m[1].trim());
  }
  const gold = [];
  for (const line of stdin.split(/\\n/)) {
    const m = line.match(/^G(\\d+)\\.\\s+(.*)$/);
    if (m) gold.push({ id: 'G' + m[1], question: m[2].trim() });
  }
  const hit = (question) => generated.find(item => item === question) || '';
  process.stdout.write(JSON.stringify({
    model: 'claude-opus-5-5',
    result: JSON.stringify({
      gold: gold.map(item => ({ id: item.id, matched: Boolean(hit(item.question)), evidence: hit(item.question) })),
      generated: generated.map((item, i) => ({ id: 'Q' + (i + 1), irrelevant: item.includes('error code'), reason: 'test' }))
    }),
    total_cost_usd: 0.01
  }));
});
`;
  const grok = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('grok 0'); process.exit(0); }
if (args[0] === 'models') { console.log('grok-4.7'); process.exit(0); }
if (args.includes('-p')) {
  process.stdout.write(JSON.stringify({ model: 'grok-4.7', text: 'PONG' }));
  process.exit(0);
}
const fileFlag = args.indexOf('--prompt-file');
const prompt = fileFlag >= 0 ? fs.readFileSync(args[fileFlag + 1], 'utf8') : '';
if (process.env.MOCK_LOG) fs.appendFileSync(process.env.MOCK_LOG, 'CALL grok\\n');
const text = prompt.includes('List the ambiguities')
  ? JSON.stringify({ questions: ['Which error code should a blank name use?'] })
  : JSON.stringify({ questions: [] });
process.stdout.write(JSON.stringify({ model: 'grok-4.7', text }));
`;
  const agy = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('agy 0'); process.exit(0); }
if (args[0] === 'models') { console.log('gemini-4-neon-high'); process.exit(0); }
if (args.includes('-p')) { console.log('PONG'); process.exit(0); }
if (args[0] !== 'acp') { console.error('unexpected agy args'); process.exit(2); }
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
function onPrompt(id, params) {
  const text = (params.prompt || []).map(b => b.text || '').join('\\n');
  if (process.env.MOCK_LOG) fs.appendFileSync(process.env.MOCK_LOG, 'CALL agy\\n');
  const answer = JSON.stringify({ questions: ['Should empty input return null or throw?', 'Should the list cap be 10 or 100?'] });
  send({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: text.includes('List the ambiguities') ? answer : '{"questions":[]}' } } } });
  send({ id, result: { stopReason: 'end_turn' } });
}
function onMessage(msg) {
  if (msg.method === undefined) return;
  const { id, method, params } = msg;
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1 } });
  if (method === 'session/new') {
    return send({ id, result: { sessionId: 's1', configOptions: [
      { id: 'model', category: 'model', options: [{ value: 'gemini-4-neon' }] },
      { id: 'thought_level', category: 'thought_level', options: [{ value: 'low' }, { value: 'high' }] },
      { id: 'mode', category: 'mode', options: [{ value: 'plan' }] }
    ], modes: { availableModes: [{ id: 'plan' }] } } });
  }
  if (method === 'session/set_config_option' || method === 'session/set_mode') return send({ id, result: {} });
  if (method === 'session/prompt') return onPrompt(id, params);
  if (id !== undefined) send({ id, result: {} });
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', data => {
  buffer += data;
  let nl;
  while ((nl = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line) onMessage(JSON.parse(line));
  }
});
`;
  fs.writeFileSync(path.join(bin, 'claude'), claude);
  fs.writeFileSync(path.join(bin, 'grok'), grok);
  fs.writeFileSync(path.join(bin, 'agy'), agy);
  for (const name of ['claude', 'grok', 'agy']) fs.chmodSync(path.join(bin, name), 0o755);
}

function runDirectBench(root, dir, extra = {}) {
  return spawnSync('bash', [path.join(BENCH, 'run-council-direct.sh')], {
    env: {
      ...process.env,
      PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
      HOME: dir,
      BENCH_ROOT: root,
      GROK_BIN: path.join(dir, 'bin', 'grok'),
      DATASET_FILE: path.join(dir, 'issues.json'),
      MOCK_LOG: path.join(dir, 'calls.log'),
      COUNCIL_RETRY_DELAY_MS: '0',
      MODEL_TIMEOUT: '30',
      PREFLIGHT_TIMEOUT: '20',
      ...extra
    },
    encoding: 'utf8',
    timeout: 120000
  });
}

test('a mock council-direct run reuses opus, scores the union, and a second launch adds no calls', () => {
  const dir = tmp('spec-cd-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  writeMocks(bin);
  const issue = issueFixture();
  fs.writeFileSync(path.join(dir, 'issues.json'), JSON.stringify({ count: 1, issues: [issue] }));
  const root = path.join(dir, 'root');
  const results = path.join(root, 'results');
  seedDirect(results, issue);
  const before = fs.readFileSync(path.join(results, '01', 'direct', 'ask', 'prompt.md'));
  const beforeScore = fs.readFileSync(path.join(results, '01', 'direct', 'score.json'));
  fs.writeFileSync(path.join(dir, 'calls.log'), '');
  const first = runDirectBench(root, dir);
  assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
  assert.deepEqual(fs.readFileSync(path.join(results, '01', 'direct', 'ask', 'prompt.md')), before);
  assert.deepEqual(fs.readFileSync(path.join(results, '01', 'direct', 'score.json')), beforeScore);
  assert.equal(fs.existsSync(path.join(results, '01', 'self_consistency')), false);
  const calls = fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean);
  assert.deepEqual(calls.filter(line => line === 'CALL claude ask'), []);
  assert.equal(calls.filter(line => line === 'CALL agy').length, 1);
  assert.equal(calls.filter(line => line === 'CALL grok').length, 1);
  assert.equal(calls.filter(line => line === 'CALL claude judge').length, 3);
  const questions = JSON.parse(fs.readFileSync(path.join(results, '01', 'council_direct', 'merged', 'questions.json'), 'utf8'));
  assert.deepEqual(questions.questions, [
    'Should empty input return null or throw?',
    'Should the list cap be 10 or 100?',
    'Which error code should a blank name use?'
  ]);
  const merged = JSON.parse(fs.readFileSync(path.join(results, '01', 'council_direct', 'merged', 'score.json'), 'utf8'));
  assert.equal(merged.matched, 2);
  assert.equal(merged.recall, 1);
  assert.equal(merged.noise, 1 / 3);
  const summary = fs.readFileSync(path.join(root, 'council-direct-summary.md'), 'utf8');
  assert.match(summary, /\| \(a\) council \| missing \|/);
  assert.match(summary, /\| \(b\) one model × 3 \| missing \|/);
  assert.match(summary, /Council-direct gate: \*\*FAIL\*\*/);
  assert.match(summary, /Council-direct gate without the noise condition: \*\*PASS\*\*/);
  assert.match(summary, /Gold items Gemini matches that Opus does not: 1/);
  assert.match(summary, /Gold items Grok matches that Opus does not: 0/);
  assert.match(summary, /keeps duplicates that are worded differently/);
  assert.match(summary, /Opus lists reused from setup \(c\): 1 of 1\. Opus judges reused from setup \(c\): 1 of 1\./);
  const second = runDirectBench(root, dir);
  assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
  const after = fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean);
  assert.equal(after.length, calls.length);
});

test('dry-run prints the ceiling and does not call a model', () => {
  const dir = tmp('spec-dry-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  writeMocks(bin);
  const issue = issueFixture();
  fs.writeFileSync(path.join(dir, 'issues.json'), JSON.stringify({ count: 1, issues: [issue] }));
  const root = path.join(dir, 'root');
  seedDirect(path.join(root, 'results'), issue);
  fs.writeFileSync(path.join(dir, 'calls.log'), '');
  const dry = spawnSync('bash', [path.join(BENCH, 'run-council-direct.sh'), '--dry-run'], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      BENCH_ROOT: root,
      DATASET_FILE: path.join(dir, 'issues.json'),
      MOCK_LOG: path.join(dir, 'calls.log')
    },
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(dry.status, 0, `${dry.stdout}\n${dry.stderr}`);
  assert.match(dry.stdout, /Model calls this launch: at most 8/);
  assert.equal(fs.readFileSync(path.join(dir, 'calls.log'), 'utf8'), '');
});
