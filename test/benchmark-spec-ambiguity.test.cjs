// Week 1 spec-ambiguity harness. Scripted CLIs only. No model is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BENCH = path.join(__dirname, '..', 'benchmarks', 'spec-ambiguity-2026-12');
const { questionsInComment, hasCodeFile } = require(path.join(BENCH, 'selection', 'gold.cjs'));
const { scoreSetup, emptyQuestions, summarizeSetups, gate, resultsTable } = require(path.join(BENCH, 'lib', 'score.cjs'));
const { interpretPrompt, directPrompt, shufflePlans } = require(path.join(BENCH, 'lib', 'prompts.cjs'));
const { sampleDecisions } = require(path.join(BENCH, 'lib', 'summarize.cjs'));

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('gold extraction keeps a maintainer question and drops process and URL noise', () => {
  const body = [
    'Thanks for the report.',
    '> Should we ignore this quoted question entirely?',
    '```',
    'Should this code sample count as a question?',
    '```',
    'Can you rebase onto main?',
    'See https://example.com/docs?topic=empty for the current behavior.',
    'Should empty input return null or throw a TypeError?',
    'Which version?'
  ].join('\n');
  const found = questionsInComment(body);
  assert.deepEqual(found, ['Should empty input return null or throw a TypeError?']);
  assert.equal(hasCodeFile(['README.md', 'src/app.ts']), true);
  assert.equal(hasCodeFile(['docs/guide.md']), false);
});

test('a copied evidence span counts, and a paraphrase does not', () => {
  const gold = [{ question: 'Should empty input throw?' }];
  const questions = ['Should empty input return null or throw?'];
  const good = scoreSetup(gold, questions, {
    gold: [{ id: 'G1', matched: true, evidence: 'Should empty input return null or throw?' }],
    generated: [{ id: 'Q1', irrelevant: false, reason: 'open' }]
  });
  assert.equal(good.recall, 1);
  assert.equal(good.noise, 0);
  const dropped = scoreSetup(gold, questions, {
    gold: [{ id: 'G1', matched: true, evidence: 'a paraphrase the model did not emit' }],
    generated: [{ id: 'Q1', irrelevant: true, reason: 'off topic' }]
  });
  assert.equal(dropped.matched, 0);
  assert.equal(dropped.recall, 0);
  assert.equal(dropped.noise, 1);
  const none = emptyQuestions(gold);
  assert.equal(none.recall, 0);
  assert.equal(none.noise, 0);
  assert.equal(none.generated, 0);
});

test('the gate needs 10 points of recall over both baselines and a noise rate that is not higher', () => {
  const row = (recall, noise) => ({ recall, noise, generated: 2, gold: 1, matched: recall, irrelevant: noise, avg_questions: 2, n: 1 });
  const pass = gate({
    council: row(0.7, 0.2),
    self_consistency: row(0.5, 0.2),
    direct: row(0.6, 0.4)
  });
  assert.equal(pass.pass, true);
  const short = gate({
    council: row(0.69, 0.2),
    self_consistency: row(0.6, 0.2),
    direct: row(0.5, 0.2)
  });
  assert.equal(short.pass, false);
  assert.equal(short.recall_ok, false);
  const noisy = gate({
    council: row(0.9, 0.31),
    self_consistency: row(0.5, 0.3),
    direct: row(0.5, 0.3)
  });
  assert.equal(noisy.pass, false);
  assert.equal(noisy.noise_ok, false);
  const table = resultsTable({
    council: { recall: 0.7, noise: 0.2, avg_questions: 2, n: 30 },
    self_consistency: { recall: 0.5, noise: 0.2, avg_questions: 1.5, n: 30 },
    direct: { recall: 0.4, noise: 0.25, avg_questions: 3, n: 30 }
  }, pass);
  assert.match(table, /\| \(a\) council \| 70\.0% \| 20\.0% \| 2\.00 \| 30 \|/);
  assert.match(table, /Gate: \*\*PASS\*\*/);
  const macro = summarizeSetups([
    { setups: { council: { recall: 1, noise: 0, generated: 2, gold: 1, matched: 1, irrelevant: 0 }, self_consistency: { recall: 0, noise: 1, generated: 1, gold: 1, matched: 0, irrelevant: 1 }, direct: { recall: 0, noise: 0, generated: 0, gold: 1, matched: 0, irrelevant: 0 } } },
    { setups: { council: { recall: 0, noise: 0, generated: 0, gold: 2, matched: 0, irrelevant: 0 }, self_consistency: { recall: 0, noise: 0, generated: 1, gold: 2, matched: 0, irrelevant: 0 }, direct: { recall: 1, noise: 0, generated: 2, gold: 2, matched: 2, irrelevant: 0 } } }
  ]);
  assert.equal(macro.council.recall, 0.5);
  assert.equal(macro.council.n, 2);
  assert.equal(macro.direct.matched, 2);
});

test('the prompt is the issue text and not the issue URL or the gold', () => {
  const issue = {
    url: 'https://github.com/example/repo/issues/9',
    issue_text: '# Empty names\n\nReject a blank name. The issue does not say whether that is a 400 or a thrown error.',
    gold_questions: [{ question: 'Is a blank name a 400 or a thrown error?', comment_url: 'https://github.com/example/repo/issues/9#issuecomment-1' }]
  };
  const prompt = interpretPrompt(issue);
  assert.match(prompt, /Reject a blank name/);
  assert.doesNotMatch(prompt, /github\.com\/example/);
  assert.doesNotMatch(prompt, /issuecomment/);
  assert.doesNotMatch(prompt, /400 or a thrown error\?/);
  assert.match(directPrompt(issue), /List the ambiguities/);
  const plans = [{ plan: 'a' }, { plan: 'b' }, { plan: 'c' }];
  const once = shufflePlans(plans, 20261216).map(item => item.index);
  const twice = shufflePlans(plans, 20261216).map(item => item.index);
  assert.deepEqual(once, twice);
  assert.equal(new Set(once).size, 3);
});

function writeMocks(bin, mode) {
  const claude = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('claude 0'); process.exit(0); }
if (args[0] === 'models') { console.log('opus\\nsonnet'); process.exit(0); }
let stdin = '';
process.stdin.on('data', d => { stdin += d; });
process.stdin.on('end', () => {
  const served = process.env.MOCK_MODE === 'bad-opus' ? 'claude-sonnet-5-5' : 'claude-opus-5-5';
  if (stdin.includes('Reply with the single word: PONG') || args.includes('PONG')) {
    process.stdout.write(JSON.stringify({ model: served, result: 'PONG' }));
    return;
  }
  const text = answer(stdin);
  if (process.env.MOCK_LOG) fs.appendFileSync(process.env.MOCK_LOG, 'CALL claude\\n');
  process.stdout.write(JSON.stringify({ model: served, result: text, total_cost_usd: 0.01 }));
});
function bump(kind) {
  const file = process.env.MOCK_STATE;
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  state[kind] = (state[kind] || 0) + 1;
  fs.writeFileSync(file, JSON.stringify(state));
  return state[kind];
}
function answer(stdin) {
  if (stdin.includes('GOLD') && stdin.includes('GENERATED')) return judge(stdin);
  if (stdin.includes('material disagreement')) {
    const bothCaps = stdin.includes('Cap the list at 10.') && stdin.includes('Cap the list at 100.');
    const bothEmpty = stdin.includes('Return null for empty input.') && stdin.includes('Throw on empty input.');
    const questions = [];
    if (bothEmpty) questions.push('Should empty input return null or throw?');
    if (bothCaps) questions.push('Should the list cap be 10 or 100?');
    return JSON.stringify({ questions });
  }
  if (stdin.includes('List the ambiguities')) {
    return JSON.stringify({ questions: ['Should empty input return null or throw?'] });
  }
  const n = bump('interpret');
  if (n === 1 || n === 2) return JSON.stringify({ plan: 'Return null and cap at 10.', decisions: ['Return null for empty input.', 'Cap the list at 10.'] });
  if (n === 3) return JSON.stringify({ plan: 'Throw and cap at 10.', decisions: ['Throw on empty input.', 'Cap the list at 10.'] });
  return JSON.stringify({ plan: 'Return null and cap at 100.', decisions: ['Return null for empty input.', 'Cap the list at 100.'] });
}
function judge(stdin) {
  const generated = [];
  for (const line of stdin.split(/\\n/)) {
    const m = line.match(/^Q\\d+\\.\\s+(.*)$/);
    if (m) generated.push(m[1].trim());
  }
  const gold = [...stdin.matchAll(/^G(\\d+)\\./gm)].map(m => 'G' + m[1]);
  return JSON.stringify({
    gold: gold.map((id, i) => ({ id, matched: i === 0 && generated.length > 0, evidence: i === 0 ? (generated[0] || '') : '' })),
    generated: generated.map((_, i) => ({ id: 'Q' + (i + 1), irrelevant: false, reason: 'open' }))
  });
}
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
const text = JSON.stringify({ plan: 'Return null and cap at 100.', decisions: ['Return null for empty input.', 'Cap the list at 100.'] });
process.stdout.write(JSON.stringify({ model: 'grok-4.7', text }));
`;
  const agy = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('agy 0'); process.exit(0); }
if (args[0] === 'models') {
  console.log(process.env.MOCK_MODE === 'bad-gemini' ? 'gemini-4-argon-high' : 'gemini-4-neon-high');
  process.exit(0);
}
if (args.includes('-p')) { console.log('PONG'); process.exit(0); }
if (args[0] !== 'acp') { console.error('unexpected agy args'); process.exit(2); }
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
const sessions = new Map();
function onPrompt(id, params) {
  const text = (params.prompt || []).map(b => b.text || '').join('\\n');
  if (process.env.MOCK_LOG) fs.appendFileSync(process.env.MOCK_LOG, 'CALL agy\\n');
  const answer = JSON.stringify({ plan: 'Throw and cap at 10.', decisions: ['Throw on empty input.', 'Cap the list at 10.'] });
  send({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } } } });
  send({ id, result: { stopReason: 'end_turn' } });
}
function onMessage(msg) {
  if (msg.method === undefined) return;
  const { id, method, params } = msg;
  if (method === 'initialize') return send({ id, result: { protocolVersion: 1 } });
  if (method === 'session/new') {
    const sessionId = 's1';
    sessions.set(sessionId, {});
    return send({ id, result: { sessionId, configOptions: [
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

function fixtureDataset(dir) {
  const file = path.join(dir, 'issues.json');
  const issue = {
    id: '01',
    repo: 'example/example',
    issue_number: 1,
    url: 'https://example.test/issues/1',
    title: 'Empty input',
    body: 'Decide what empty input does and how long the list may be.',
    issue_text: '# Empty input\n\nDecide what empty input does and how long the list may be. The current text does not say.',
    gold_questions: [{
      question: 'Should empty input return null or throw?',
      comment_url: 'https://example.test/issues/1#issuecomment-1',
      comment_id: '1',
      author: 'maint',
      author_association: 'MEMBER',
      created_at: '2026-01-01T00:00:00Z'
    }]
  };
  fs.writeFileSync(file, JSON.stringify({ protocol: 'test', count: 1, issues: [issue] }));
  return file;
}

function runBench(env) {
  const dir = tmp('spec-bench-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  writeMocks(bin, env.MOCK_MODE || '');
  const dataset = fixtureDataset(dir);
  const root = path.join(dir, 'root');
  const log = path.join(dir, 'calls.log');
  const state = path.join(dir, 'state.json');
  fs.writeFileSync(log, '');
  fs.writeFileSync(state, '{}');
  const result = spawnSync('bash', [path.join(BENCH, 'run.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      BENCH_ROOT: root,
      GROK_BIN: path.join(bin, 'grok'),
      DATASET_FILE: dataset,
      MOCK_LOG: log,
      MOCK_STATE: state,
      COUNCIL_RETRY_DELAY_MS: '0',
      MODEL_TIMEOUT: '30',
      PREFLIGHT_TIMEOUT: '20',
      ...env
    },
    encoding: 'utf8',
    timeout: 120000
  });
  const read = file => {
    try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return ''; }
  };
  return { code: result.status, out: `${result.stdout}\n${result.stderr}`, log: fs.readFileSync(log, 'utf8'), root, dir, read, signal: result.signal, error: result.error };
}

test('preflight aborts when the served Claude id is not opus, and when agy does not list the Gemini pin', () => {
  const sonnet = runBench({ MOCK_MODE: 'bad-opus', PREFLIGHT_ONLY: '1' });
  assert.notEqual(sonnet.code, 0, sonnet.out);
  assert.match(sonnet.out, /not a claude-opus model|STOP/);
  assert.doesNotMatch(sonnet.log, /CALL /);
  const gemini = runBench({ MOCK_MODE: 'bad-gemini', PREFLIGHT_ONLY: '1' });
  assert.notEqual(gemini.code, 0, gemini.out);
  assert.match(gemini.out, /gemini-4-neon-high/);
  assert.doesNotMatch(gemini.log, /CALL /);
});

test('a mock run scores one issue, records the raw replies, and a second launch does not call the models again', () => {
  const first = runBench({});
  assert.equal(first.code, 0, first.out);
  assert.match(first.read('results/preflight.json'), /"ok": true/);
  assert.match(first.read('results/preflight.json'), /claude-opus-5-5|opus/);
  assert.match(first.read('summary.md'), /Gate: \*\*FAIL\*\*/);
  const score = JSON.parse(first.read('results/01/council/score.json'));
  assert.equal(score.status, 'OK');
  assert.equal(score.recall, 1);
  assert.equal(score.generated, 2);
  assert.equal(score.noise, 0);
  assert.ok(fs.existsSync(path.join(first.root, 'results', '01', 'council', 'interpret-opus', 'prompt.md')));
  assert.ok(fs.existsSync(path.join(first.root, 'results', '01', 'council', 'interpret-opus', 'answer.md')));
  assert.match(fs.readFileSync(path.join(first.root, 'results', '01', 'council', 'interpret-gemini', 'answer.md'), 'utf8'), /Throw on empty input/);
  const calls = first.log.split('\n').filter(line => line.startsWith('CALL '));
  assert.ok(calls.some(line => line.includes('claude')));
  assert.ok(calls.some(line => line.includes('agy')));
  assert.ok(calls.some(line => line.includes('grok')));
  const prompt = fs.readFileSync(path.join(first.root, 'results', '01', 'council', 'interpret-opus', 'prompt.md'), 'utf8');
  assert.doesNotMatch(prompt, /example\.test/);
  const second = spawnSync('bash', [path.join(BENCH, 'run.sh')], {
    env: {
      ...process.env,
      PATH: `${path.join(first.dir, 'bin')}:${process.env.PATH}`,
      HOME: first.dir,
      BENCH_ROOT: first.root,
      GROK_BIN: path.join(first.dir, 'bin', 'grok'),
      DATASET_FILE: path.join(first.dir, 'issues.json'),
      MOCK_LOG: path.join(first.dir, 'calls.log'),
      MOCK_STATE: path.join(first.dir, 'state.json'),
      COUNCIL_RETRY_DELAY_MS: '0',
      MODEL_TIMEOUT: '30',
      PREFLIGHT_TIMEOUT: '20'
    },
    encoding: 'utf8',
    timeout: 120000
  });
  assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
  const after = fs.readFileSync(path.join(first.dir, 'calls.log'), 'utf8').split('\n').filter(line => line.startsWith('CALL '));
  assert.equal(after.length, calls.length, 'a finished score is not sent to a model again');
});

test('the spot-check sample is stable for the same decisions', () => {
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push({ key: `k${String(i).padStart(2, '0')}`, text: 'q' });
  const a = sampleDecisions(rows).map(row => row.key);
  const b = sampleDecisions(rows).map(row => row.key);
  assert.deepEqual(a, b);
  assert.equal(a.length, 20);
});

test('the collected dataset is 30 real issues with verified gold links', () => {
  const dataset = JSON.parse(fs.readFileSync(path.join(BENCH, 'dataset', 'issues.json'), 'utf8'));
  const verified = JSON.parse(fs.readFileSync(path.join(BENCH, 'selection', 'verified.json'), 'utf8'));
  const pages = JSON.parse(fs.readFileSync(path.join(BENCH, 'selection', 'search-pages.json'), 'utf8'));
  const repos = JSON.parse(fs.readFileSync(path.join(BENCH, 'selection', 'repos-page-1.json'), 'utf8'));
  assert.equal(dataset.issues.length, 30);
  assert.equal(verified.ok, true);
  assert.equal(verified.items.length, 30);
  const seen = new Set();
  const perRepo = {};
  const searched = new Set();
  for (const page of pages.pages) for (const number of page.numbers) searched.add(`${page.repo}#${number}`);
  const kept = new Set(repos.kept.map(repo => repo.full_name));
  for (const issue of dataset.issues) {
    assert.match(issue.url, /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+$/);
    assert.equal(issue.issue_text, `# ${issue.title}\n\n${issue.body}`);
    assert.ok(issue.gold_questions.length >= 1);
    assert.ok(kept.has(issue.repo), issue.repo);
    assert.ok(searched.has(`${issue.repo}#${issue.issue_number}`), `${issue.repo}#${issue.issue_number}`);
    perRepo[issue.repo] = (perRepo[issue.repo] || 0) + 1;
    assert.ok(perRepo[issue.repo] <= 6);
    for (const gold of issue.gold_questions) {
      assert.match(gold.comment_url, /issuecomment-\d+/);
      assert.ok(!issue.issue_text.includes(gold.comment_url));
      assert.ok(gold.question.endsWith('?'));
    }
    assert.ok(!seen.has(issue.url));
    seen.add(issue.url);
    const check = verified.items.find(item => item.id === issue.id);
    assert.equal(check.http, 200);
    assert.equal(check.comments.length, issue.gold_questions.length);
  }
  assert.equal(Object.keys(perRepo).length >= 5, true);
  const readme = fs.readFileSync(path.join(BENCH, 'README.md'), 'utf8');
  assert.match(readme, /pending a Mac run/i);
  assert.match(readme, /PASS or FAIL is not in this folder/);
  assert.doesNotMatch(readme, /Gate: \*\*PASS\*\*/);
  assert.doesNotMatch(readme, /Gate: \*\*FAIL\*\*/);
});
