// Round 2 of the polish-critique benchmark. No model is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BENCH = path.join(__dirname, '..', 'benchmarks', 'polish-critique-2026-12-r2');
const ROUND1 = path.join(__dirname, '..', 'benchmarks', 'polish-critique-2026-12');
const { minimumDetectableGap } = require(path.join(BENCH, 'lib', 'stats.cjs'));
const { schedule } = require(path.join(BENCH, 'lib', 'schedule.cjs'));
const { judgePrompt } = require(path.join(BENCH, 'lib', 'judge.cjs'));
const { summarize } = require(path.join(BENCH, 'lib', 'summarize.cjs'));
const { usageFromText } = require(path.join(BENCH, 'lib', 'usage.cjs'));
const { grokText, reasonLine } = require(path.join(BENCH, 'lib', 'grok-text.cjs'));

const TASKS = [
  'drone-delivery-service',
  'ai-hiring-platform',
  'carbon-offset-marketplace',
  'clinic-appointment-desk',
  'warehouse-robot-fleet',
  'school-lunch-accounts'
];

test('round 2 keeps six specs and does not leak the answer key', () => {
  const tasksDir = path.join(BENCH, 'tasks');
  assert.deepEqual(fs.readdirSync(tasksDir).sort(), [...TASKS].sort());
  let flaws = 0;
  const counts = [];
  for (const task of TASKS) {
    const spec = fs.readFileSync(path.join(tasksDir, task, 'spec.md'), 'utf8');
    const data = JSON.parse(fs.readFileSync(path.join(tasksDir, task, 'flaws.json'), 'utf8'));
    flaws += data.flaws.length;
    counts.push(data.flaws.length);
    assert.equal(data.nonissues.length, 2, task);
    for (const item of data.nonissues) {
      assert.ok(spec.includes(item.claim), `${task} ${item.id} is not a claim in the spec`);
    }
    for (const flaw of data.flaws) {
      const window = flaw.explanation.slice(40, 110);
      assert.ok(window.length >= 50, flaw.id);
      assert.ok(!spec.includes(window), `${task} ${flaw.id} leaks its explanation into the spec`);
    }
  }
  assert.equal(flaws, 26);
  assert.deepEqual(counts, [5, 4, 4, 5, 4, 4]);
  assert.ok(fs.existsSync(path.join(ROUND1, 'tasks', 'realtime-collab-editor', 'spec.md')));
  assert.ok(fs.existsSync(path.join(ROUND1, 'tasks', 'decentralized-identity', 'spec.md')));
});

test('the replaced hiring and carbon flaws are the cross-section versions', () => {
  const hiring = JSON.parse(fs.readFileSync(path.join(BENCH, 'tasks', 'ai-hiring-platform', 'flaws.json'), 'utf8'));
  const carbon = JSON.parse(fs.readFileSync(path.join(BENCH, 'tasks', 'carbon-offset-marketplace', 'flaws.json'), 'utf8'));
  assert.match(hiring.flaws.find(f => f.id === 'F4').explanation, /humans make every final hiring choice/);
  assert.match(hiring.flaws.find(f => f.id === 'F4').explanation, /not this flaw/);
  assert.match(carbon.flaws.find(f => f.id === 'F3').explanation, /sample of projects/);
  assert.match(carbon.flaws.find(f => f.id === 'F3').explanation, /Moral-licensing research is not this flaw/);
  const round1Hiring = JSON.parse(fs.readFileSync(path.join(ROUND1, 'tasks', 'ai-hiring-platform', 'flaws.json'), 'utf8'));
  assert.match(round1Hiring.flaws.find(f => f.id === 'F4').explanation, /deleted after 2 years/);
});

test('the planning minimum detectable recall gap is 17.5 points at p = 0.5', () => {
  const gap = minimumDetectableGap({ reps: 5, flawsPerTask: [5, 4, 4, 5, 4, 4], p: 0.5 });
  assert.equal(gap.tasks, 6);
  assert.ok(Math.abs(gap.gap - 0.17471177972568028) < 1e-12);
  assert.ok(Math.abs(gap.se - 0.06236095644623236) < 1e-12);
  const easier = minimumDetectableGap({ reps: 5, flawsPerTask: [5, 4, 4, 5, 4, 4], p: 0.8 });
  assert.ok(Math.abs(easier.gap - 0.13976942378054422) < 1e-9);
});

test('council and single runs alternate, and a dollar in the judge prompt survives', () => {
  const lines = schedule(TASKS, 5, 5, ['council', 'single']);
  assert.equal(lines.length, 60);
  assert.equal(lines[0], 'drone-delivery-service council 1');
  assert.equal(lines[1], 'drone-delivery-service single 1');
  assert.equal(lines[12], 'drone-delivery-service single 2');
  assert.equal(lines[13], 'drone-delivery-service council 2');
  const onlyCouncil = schedule(TASKS, 5, 5, ['council']);
  assert.ok(onlyCouncil.every(line => line.includes(' council ')));
  assert.equal(onlyCouncil.length, 30);
  const prompt = judgePrompt({
    flaws: [{ id: 'F1', category: 'cost', title: 'Price', explanation: 'The tier is fine.' }],
    nonissues: [{ id: 'N1', claim: '$500/month, up to 100 candidates scored', whyNotAFlaw: 'A price is not a flaw.' }]
  }, 'the critique');
  assert.match(prompt, /\$500\/month, up to 100 candidates scored/);
});

test('usage JSON is copied when a CLI wrote it, and left null when it did not', () => {
  const found = usageFromText(JSON.stringify({
    usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 3 },
    total_cost_usd: 0.02
  }));
  assert.equal(found.input_tokens, 13);
  assert.equal(found.output_tokens, 4);
  assert.equal(found.cost_usd, 0.02);
  assert.deepEqual(usageFromText('no usage here'), { cost_usd: null, input_tokens: null, output_tokens: null });
});

test('an empty Grok cross-check is named and kept out of kappa', () => {
  const res = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-r2-'));
  const write = (arm, score, cross, usage) => {
    const dir = path.join(res, 'alpha', arm);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'score.json'), JSON.stringify(score));
    if (cross) fs.writeFileSync(path.join(dir, 'cross.json'), JSON.stringify(cross));
    if (usage) fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify(usage));
  };
  const ok = { status: 'OK', found: 1, flawsTotal: 2, recall: 0.5, falsePositives: 0, precision: 1, extras: 0, flawHits: { F1: true, F2: false } };
  write('council-1', ok, { status: 'NOT_CROSS_JUDGED', error: 'empty output after one retry' }, { wall_seconds: 12, cost_usd: null, input_tokens: null });
  write('single-1', ok, { status: 'OK', flawHits: { F1: true, F2: false } }, { wall_seconds: 9, cost_usd: 0.5, input_tokens: 100 });
  const text = summarize(res);
  assert.match(text, /not cross-judged/);
  assert.match(text, /Not in the kappa, and not dropped: alpha council-1/);
  assert.match(text, /Cohen's kappa/);
  assert.match(text, /\| council \| 1 \| 12s \| not reported \| not reported \|/);
  assert.match(text, /\| single \| 1 \| 9s \| \$0\.50 \(1 runs\) \| 100 \(1 runs\) \|/);
  assert.match(text, /seed 20261207/);
});

test('a Grok JSON reply keeps its text when the process stopped early, and names a timeout', () => {
  const hit = grokText(JSON.stringify({ text: '{"flaws":[]}', stopReason: 'max_turns', total_cost_usd: 0.1 }));
  assert.equal(hit.text, '{"flaws":[]}');
  assert.equal(hit.stopReason, 'max_turns');
  assert.equal(hit.cost_usd, 0.1);
  const empty = grokText('{"type":"error","message":"max turns reached"}');
  assert.equal(empty.text, '');
  assert.match(reasonLine(empty, 142), /max turns reached/);
  assert.match(reasonLine(empty, 142), /timed out/);
});

test('run.sh keeps Opus, five reps, and does not pass --tools none to Grok', () => {
  execFileSync('bash', ['-n', path.join(BENCH, 'run.sh')], { stdio: 'pipe' });
  const source = fs.readFileSync(path.join(BENCH, 'run.sh'), 'utf8');
  assert.match(source, /SINGLE_CANDIDATES=\$\{SINGLE_CANDIDATES:-"claude-opus-5-5 opus"\}/);
  assert.match(source, /RUNS_COUNCIL=\$\{RUNS_COUNCIL:-5\}/);
  assert.match(source, /RUNS_SINGLE=\$\{RUNS_SINGLE:-5\}/);
  assert.match(source, /--disallowed-tools/);
  assert.match(source, /--output-format json/);
  assert.match(source, /--max-turns 12/);
  assert.match(source, /CROSS_TIMEOUT=\$\{CROSS_TIMEOUT:-900\}/);
  assert.match(source, /judge-grok\.md/);
  assert.match(source, /NOT_CROSS_JUDGED/);
  assert.match(source, /retrying once/);
  assert.match(source, /oc-polish-critique-r2/);
  const commands = source.split('\n').filter(line => !line.trim().startsWith('#'));
  assert.ok(!commands.some(line => line.includes('--tools none')));
  const readme = fs.readFileSync(path.join(BENCH, 'README.md'), 'utf8');
  assert.match(readme, /17\.5 percentage points/);
  assert.match(readme, /before any round-2 run/);
  assert.match(readme, /summary\.md` is written only when every planned council run/);
});
