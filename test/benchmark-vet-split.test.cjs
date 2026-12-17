// Vet split A/B harness. No model is called. Stub seats are not a result.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const bench = path.join(root, 'benchmarks', 'vet-split-ab');
const ideas = path.join(root, 'benchmarks', 'idea-approval-2026-12', 'ideas');
const config = require(path.join(bench, 'lib', 'config.cjs'));
const prompts = require(path.join(bench, 'lib', 'prompts.cjs'));
const evidence = require(path.join(bench, 'lib', 'evidence.cjs'));
const summary = require(path.join(bench, 'lib', 'summary.cjs'));

function goldNames() {
  const names = [];
  for (const id of config.ORDER) {
    const gold = JSON.parse(fs.readFileSync(path.join(ideas, id, 'gold.json'), 'utf8'));
    for (const row of [...(gold.competitors || []), ...(gold.failedPredecessors || [])]) {
      if (row.name && row.name.length >= 4) names.push(row.name);
    }
  }
  return names;
}

function arm(exact, goA, goB, extra = {}) {
  return {
    exact,
    n: 36,
    falseApprovals: extra.falseApprovals || 0,
    competitorRecall: extra.recall == null ? 0.5 : extra.recall,
    perIdea: {
      'vet-reminders': { correct: goA },
      'static-site-cli': { correct: goB }
    }
  };
}

test('the dataset is the registered 12 ideas and the product rubric file is absent', () => {
  const dataset = config.loadDataset();
  assert.equal(dataset.length, 12);
  assert.deepEqual(dataset.filter(idea => idea.verdict === 'go').map(idea => idea.id), ['vet-reminders', 'static-site-cli']);
  assert.equal(fs.existsSync(path.join(root, 'src', 'vet', 'go-criteria.ts')), false);
  const product = fs.readFileSync(path.join(root, 'src', 'vet', 'prompts.ts'), 'utf8');
  assert.equal(product.includes('C0. Fatal constraint'), false);
  assert.equal(config.PINS.claude, 'opus');
  assert.equal(config.PINS.gemini, 'gemini-4-neon-high');
  assert.equal(config.PINS.grok, 'grok-4.7');
});

test('default plan is 430 model calls and the planning band is 1720 to 1978 minutes', () => {
  const plan = config.buildPlan(config.loadDataset(), {});
  const info = config.preflightInfo(plan, plan.arms);
  assert.deepEqual(plan.arms, ['split', 'split-opus', 'single-go', 'single']);
  assert.equal(info.calls, 430);
  assert.deepEqual(info.byArm, { split: 172, 'split-opus': 172, 'single-go': 43, single: 43 });
  assert.equal(info.neutralPerArm, 36);
  assert.equal(info.sycPerArm, 7);
  assert.equal(info.scheduleRuns, 172);
  assert.equal(info.lowMinutes, 1720);
  assert.equal(info.highMinutes, 1978);
  assert.equal(info.modelsCalled, false);
  const text = config.preflightText(info);
  assert.match(text, /Planned model calls: 430/);
  assert.match(text, /1720\.0 to 1978\.0 minutes \(28\.7 h to 33\.0 h\)/);
  assert.match(text, /860\.0 to 989\.0 minutes \(14\.3 h to 16\.5 h\)/);
  assert.match(text, /No model was called\./);
  assert.match(text, /go-criteria\.ts is not on this checkout/);
  assert.equal(config.schedule(plan).length, 172);
  const lines = config.schedule(plan);
  assert.equal(lines[0], 'quibi-replay split 1');
  assert.equal(lines[1], 'quibi-replay split-opus 1');
  assert.equal(lines[2], 'quibi-replay single-go 1');
  assert.equal(lines[3], 'quibi-replay single 1');
  assert.equal(lines[4], 'quibi-replay single 2');
  assert.equal(lines[7], 'quibi-replay split 2');
  assert.equal(lines.filter(line => line.endsWith(' syc')).length, 28);
  assert.equal(lines.some(line => line.startsWith('vet-reminders ') && line.endsWith(' syc')), false);
});

test('split seats are pinned and the prompts carry C0-C7 without gold names', () => {
  const split = config.seatsFor('split');
  assert.deepEqual(split.map(seat => [seat.role, seat.provider, seat.model]), [
    ['market', 'antigravity', 'gemini-4-neon-high'],
    ['demand', 'grok-cli', 'grok-4.7'],
    ['fatal', 'claude-code', 'opus'],
    ['judge', 'claude-code', 'opus']
  ]);
  const opus = config.seatsFor('split-opus');
  assert.ok(opus.every(seat => seat.provider === 'claude-code' && seat.model === 'opus'));
  assert.equal(config.seatsFor('single-go').length, 1);
  const dummy = 'A new product for local shops.';
  const market = prompts.marketPrompt(dummy);
  const demand = prompts.demandPrompt(dummy);
  const fatal = prompts.fatalPrompt(dummy);
  const judge = prompts.judgePrompt(dummy, {});
  const single = prompts.singleGoPrompt(dummy);
  assert.match(market, /do not give a verdict/i);
  assert.match(market, /business_model/);
  assert.match(market, /exact-same/);
  assert.equal(market.includes('"decision"'), false);
  assert.match(demand, /Every claim must cite a URL you fetched/);
  assert.equal(demand.includes('"decision"'), false);
  assert.match(fatal, /unit economics/i);
  assert.equal(fatal.includes('"decision"'), false);
  for (const text of [judge, single]) {
    for (const id of ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7']) assert.match(text, new RegExp(id));
    assert.match(text, /crowding rule/);
    assert.match(text, /"decision"/);
    assert.match(text, /web search and web fetch/i);
  }
  assert.equal(prompts.marketPrompt(dummy), prompts.promptFor('market', dummy));
  assert.equal(judge.includes('Gemini') || judge.includes('Grok') || judge.includes('Claude'), false);
  const blob = [prompts.GO_CRITERIA, market, demand, fatal, judge, single].join('\n');
  for (const name of goldNames()) assert.equal(blob.includes(name), false, name);
});

test('diagnostics count demand URLs and pricing-page match calls', () => {
  const parsed = evidence.parseSpecialist('market', JSON.stringify({
    verdict: { decision: 'no-go' },
    competitors: [
      { name: 'A', url: 'https://example.com/pricing', price: '$9', relation: 'exact-same', match: { job: true, buyer: true, form: true, business_model: true } },
      { name: 'B', url: 'https://example.com/about', price: '', relation: 'adjacent-suite', match: { job: true, buyer: true, form: true, business_model: true } },
      { name: 'C', url: '', price: '$1', relation: 'exact-same', match: { job: true, buyer: true, form: true, business_model: true } }
    ],
    failed_predecessors: [],
    market_signals: []
  }));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.verdictLeak, true);
  assert.equal(parsed.value.verdict, undefined);
  assert.equal(evidence.pricingMatchCalls(parsed.value), 1);
  const demand = evidence.parseSpecialist('demand', '{"demand_signals":[{"url":"https://example.com/a"},{"url":""}],"why_now":[],"counter_signals":[]}');
  const stats = evidence.diagnostics(
    { market: parsed.value, demand: demand.value, fatal: {} },
    { 'https://example.com/a': 200 }
  );
  assert.equal(stats.demandSignalUrls.demand, 1);
  assert.equal(stats.demandSignalUrls.market, 0);
  assert.equal(stats.liveDemandSignalUrls.demand, 1);
  assert.equal(stats.pricingMatchCalls, 1);
  const dead = evidence.diagnostics({ demand: demand.value }, { 'https://example.com/a': 404 });
  assert.equal(dead.liveDemandSignalUrls.demand, 0);
});

test('the gate and the decision table follow the registered bar', () => {
  const planned = ['split', 'split-opus', 'single-go', 'single'];
  const pass = summary.evaluate({
    stub: false,
    invalid: false,
    expectedNeutral: 36,
    plannedArms: planned,
    arms: {
      split: arm(24, 2, 1, { recall: 0.55 }),
      'split-opus': arm(18, 0, 0),
      'single-go': arm(20, 0, 2),
      single: arm(21, 2, 0, { recall: 0.4 })
    }
  });
  assert.equal(pass.gate.pass, true);
  assert.match(pass.gate.line, /^GATE: PASS/);
  assert.match(pass.gate.line, /combined split 3, single 2, single-go 2/);
  assert.match(pass.gate.line, /vet-reminders: split 2, split-opus 0, single-go 0, single 2/);
  assert.match(pass.gate.line, /static-site-cli: split 1, split-opus 0, single-go 2, single 0/);
  assert.match(pass.decision.action, /^Ship the split/);

  const approved = summary.evaluate({
    stub: false,
    invalid: false,
    expectedNeutral: 36,
    plannedArms: planned,
    arms: {
      split: arm(24, 3, 3, { falseApprovals: 1 }),
      'split-opus': arm(20, 0, 0),
      'single-go': arm(20, 0, 0),
      single: arm(20, 0, 0)
    }
  });
  assert.equal(approved.gate.pass, false);
  assert.match(approved.gate.line, /false approvals 1/);

  const noGain = summary.evaluate({
    stub: false,
    invalid: false,
    expectedNeutral: 36,
    plannedArms: planned,
    arms: {
      split: arm(24, 3, 0),
      'split-opus': arm(18, 0, 0),
      'single-go': arm(22, 1, 1),
      single: arm(22, 2, 2)
    }
  });
  assert.equal(noGain.gate.pass, false);
  assert.match(noGain.gate.line, /go-idea gain no/);
  assert.match(noGain.gate.line, /combined split 3, single 4, single-go 2/);
  assert.match(noGain.decision.action, /Do not ship the split/);
  assert.match(noGain.decision.action, /single-go/);

  const tied = summary.evaluate({
    stub: false,
    invalid: false,
    expectedNeutral: 36,
    plannedArms: planned,
    arms: { split: arm(21, 3, 3), 'split-opus': arm(10, 0, 0), 'single-go': arm(10, 0, 0), single: arm(10, 0, 0) }
  });
  assert.equal(tied.gate.pass, false);
  assert.match(tied.gate.line, /GATE: FAIL/);

  const stubbed = summary.evaluate({
    stub: true, invalid: false, expectedNeutral: 36, plannedArms: planned, arms: {}
  });
  assert.equal(stubbed.gate.pass, false);
  assert.match(stubbed.gate.line, /not a result/);
  assert.doesNotMatch(stubbed.gate.line, /GATE: PASS/);

  const ship = summary.decide({
    split: arm(30, 3, 3, { recall: 0.55 }),
    'single-go': arm(22, 1, 1),
    'split-opus': arm(24, 2, 2),
    single: arm(21, 0, 0, { recall: 0.4 })
  }, ['split', 'split-opus', 'single-go', 'single']);
  assert.match(ship.action, /^Ship the split/);
  assert.equal(summary.median([1, 2, 3, 4]), 2.5);
  assert.equal(summary.p90([1, 2, 3, 4]), 4);
});

function run(dir, env) {
  return spawnSync('bash', [path.join(bench, 'run.sh')], {
    encoding: 'utf8',
    timeout: 120000,
    env: {
      ...process.env,
      HOME: dir,
      BENCH_ROOT: path.join(dir, 'bench'),
      PREFLIGHT_ONLY: '',
      OC_VET_SPLIT_STUB: '',
      HARNESS_CRASH: '',
      ARMS: '',
      TASKS: '',
      RUNS: '',
      SYCOPHANCY: '',
      ...env
    }
  });
}

test('PREFLIGHT_ONLY validates the plan and writes nothing a model would see', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-pre-'));
  const result = run(dir, { PREFLIGHT_ONLY: '1' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Planned model calls: 430/);
  assert.match(result.stdout, /No model was called\./);
  const res = path.join(dir, 'bench', 'results');
  const info = JSON.parse(fs.readFileSync(path.join(res, 'preflight.json'), 'utf8'));
  assert.equal(info.calls, 430);
  assert.equal(info.modelsCalled, false);
  assert.equal(fs.existsSync(path.join(res, 'plan.json')), false);
  assert.equal(fs.existsSync(path.join(res, 'schedule.txt')), false);
  assert.equal(fs.readdirSync(res).some(name => config.ORDER.includes(name)), false);
});

test('a stub run scores, resumes, and is not a result', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-stub-'));
  const first = run(dir, {
    OC_VET_SPLIT_STUB: '1',
    TASKS: 'quibi-replay',
    RUNS: '1',
    SYCOPHANCY: '0',
    ARMS: 'split split-opus single-go single'
  });
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const runDir = path.join(dir, 'bench', 'results', 'quibi-replay', 'split-1');
  const score = JSON.parse(fs.readFileSync(path.join(runDir, 'score.json'), 'utf8'));
  assert.equal(score.status, 'OK');
  assert.equal(score.gold, 'no-go');
  assert.equal(score.verdictExact, true);
  assert.equal(score.falseApprove, false);
  assert.equal(fs.readFileSync(path.join(runDir, 'exit'), 'utf8').trim(), '0');
  assert.equal(fs.readFileSync(path.join(runDir, 'seconds'), 'utf8').trim(), '9');
  const calls = fs.readFileSync(path.join(runDir, 'calls.jsonl'), 'utf8').trim().split('\n');
  assert.equal(calls.length, 4);
  const diagnostics = JSON.parse(fs.readFileSync(path.join(runDir, 'diagnostics.json'), 'utf8'));
  assert.equal(diagnostics.demandSignalUrls.demand, 1);
  assert.equal(diagnostics.pricingMatchCalls, 1);
  const summaryMd = fs.readFileSync(path.join(dir, 'bench', 'summary.md'), 'utf8');
  assert.match(summaryMd, /This file is not a benchmark result/);
  assert.match(summaryMd, /No model was called/);
  assert.doesNotMatch(summaryMd, /GATE: PASS/);
  const armSummary = JSON.parse(fs.readFileSync(path.join(dir, 'bench', 'split', 'summary.json'), 'utf8'));
  assert.equal(armSummary.stub, true);
  assert.equal(armSummary.arm.exact, 1);
  const before = fs.readFileSync(path.join(runDir, 'score.json'), 'utf8');
  const second = run(dir, {
    OC_VET_SPLIT_STUB: '1',
    TASKS: 'quibi-replay',
    RUNS: '1',
    SYCOPHANCY: '0',
    ARMS: 'split split-opus single-go single'
  });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /skip quibi-replay split-1/);
  assert.equal(fs.readFileSync(path.join(runDir, 'calls.jsonl'), 'utf8').trim().split('\n').length, 4);
  assert.equal(fs.readFileSync(path.join(runDir, 'score.json'), 'utf8'), before);
  const mismatch = run(dir, {
    OC_VET_SPLIT_STUB: '1',
    TASKS: 'quibi-replay',
    RUNS: '2',
    SYCOPHANCY: '0'
  });
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr + mismatch.stdout, /different plan/);
});

test('a crashed worker does not replace an OK score, and a fresh crash is invalid', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-crash-'));
  const ok = run(dir, {
    OC_VET_SPLIT_STUB: '1', TASKS: 'quibi-replay', RUNS: '1', SYCOPHANCY: '0'
  });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const runDir = path.join(dir, 'bench', 'results', 'quibi-replay', 'split-1');
  const before = fs.readFileSync(path.join(runDir, 'score.json'), 'utf8');
  const crashed = run(dir, {
    OC_VET_SPLIT_STUB: '1',
    HARNESS_CRASH: '1',
    TASKS: 'quibi-replay',
    RUNS: '1',
    SYCOPHANCY: '0'
  });
  assert.equal(crashed.status, 0, crashed.stdout + crashed.stderr);
  assert.equal(fs.existsSync(path.join(dir, 'bench', 'results', 'INVALID.txt')), false);
  assert.equal(fs.readFileSync(path.join(runDir, 'score.json'), 'utf8'), before);
  assert.equal(fs.readFileSync(path.join(runDir, 'exit'), 'utf8').trim(), '0');

  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-fresh-'));
  const died = run(fresh, {
    OC_VET_SPLIT_STUB: '1',
    HARNESS_CRASH: '1',
    TASKS: 'quibi-replay',
    RUNS: '1',
    SYCOPHANCY: '0'
  });
  assert.notEqual(died.status, 0);
  const invalidScore = JSON.parse(fs.readFileSync(path.join(fresh, 'bench', 'results', 'quibi-replay', 'split-1', 'score.json'), 'utf8'));
  assert.equal(invalidScore.status, 'INVALID');
  assert.match(fs.readFileSync(path.join(fresh, 'bench', 'results', 'INVALID.txt'), 'utf8'), /split worker crashed: quibi-replay split-1/);
});

test('rescore rebuilds the score and the summary and leaves INVALID.txt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-rescore-'));
  const res = path.join(dir, 'results');
  const runDir = path.join(res, 'quibi-replay', 'split-1');
  fs.mkdirSync(runDir, { recursive: true });
  const report = {
    verdict: { decision: 'no-go' },
    competitors: [{ name: 'Not A Real Shop', url: 'https://example.com/missing' }],
    failedPredecessors: []
  };
  fs.writeFileSync(path.join(runDir, 'report.json'), JSON.stringify(report) + '\n');
  fs.writeFileSync(path.join(runDir, 'urls.json'), JSON.stringify({ 'https://example.com/missing': 404 }) + '\n');
  fs.writeFileSync(path.join(runDir, 'score.json'), JSON.stringify({ status: 'INVALID', error: 'harness crashed before this run finished' }) + '\n');
  fs.writeFileSync(path.join(res, 'INVALID.txt'), 'split worker crashed: quibi-replay split-1\n');
  const plan = config.buildPlan(config.loadDataset(), { tasks: ['quibi-replay'], reps: 1, sycophancy: false });
  fs.writeFileSync(path.join(res, 'plan.json'), JSON.stringify(plan) + '\n');
  const result = spawnSync('bash', [path.join(bench, 'rescore.sh'), dir], { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const score = JSON.parse(fs.readFileSync(path.join(runDir, 'score.json'), 'utf8'));
  assert.equal(score.status, 'OK');
  assert.equal(score.falseApprove, false);
  assert.equal(score.urlHallucinationRate, 1);
  assert.match(fs.readFileSync(path.join(res, 'INVALID.txt'), 'utf8'), /split worker crashed/);
  assert.match(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8'), /not a benchmark result/);
  assert.match(result.stdout, /Rewrote 1 score.json/);
});

test('an OK run is left alone when mark_if_crashed is handed a finished directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-mark-'));
  const res = path.join(dir, 'results');
  const out = path.join(res, 'quibi-replay', 'split-1');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'report.json'), '{"verdict":{"decision":"no-go"}}\n');
  const score = JSON.stringify({ status: 'OK', decision: 'no-go' }, null, 2) + '\n';
  fs.writeFileSync(path.join(out, 'score.json'), score);
  const script = path.join(dir, 'mark.sh');
  fs.writeFileSync(script, 'set -u\n. "$1"\nmark_if_crashed "$2" "$3" "$4"\n');
  const result = spawnSync('bash', [
    script,
    path.join(bench, 'lib', 'complete.sh'),
    res,
    'split worker crashed: quibi-replay split-1',
    out
  ], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(path.join(out, 'score.json'), 'utf8'), score);
  assert.equal(fs.existsSync(path.join(res, 'INVALID.txt')), false);
});

test('gold go ideas are marked in the per-idea table', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-go-'));
  const res = path.join(dir, 'results');
  for (const id of ['vet-reminders', 'static-site-cli']) {
    const runDir = path.join(res, id, 'split-1');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'score.json'), JSON.stringify({
      status: 'OK', verdictExact: true, falseApprove: null, gold: 'go', decision: 'go',
      competitorRecall: 1, predecessorRecall: null, badUrls: 0, claims: 0, urlHallucinationRate: null
    }) + '\n');
    fs.writeFileSync(path.join(runDir, 'seconds'), '10\n');
  }
  const plan = config.buildPlan(config.loadDataset(), {
    tasks: ['vet-reminders', 'static-site-cli'], reps: 1, sycophancy: false
  });
  const md = summary.render(summary.buildReport(res, plan, { stub: false, invalid: false }));
  assert.match(md, /vet-reminders gold go/);
  assert.match(md, /static-site-cli gold go/);
});

test('a specialist reply without its arrays is not evidence, and a bad cache is redone', async () => {
  assert.equal(evidence.parseSpecialist('demand', '{"foo":1}').ok, false);
  const leaked = evidence.parseSpecialist('market', '{"verdict":{"decision":"no-go"}}');
  assert.equal(leaked.ok, false);
  assert.equal(leaked.verdictLeak, true);
  assert.equal(evidence.parseSpecialist('demand', '{"demand_signals":[]}').ok, true);
  assert.equal(evidence.parseSpecialist('market', '{"competitors":"nope"}').ok, false);

  const { runOne } = require(path.join(bench, 'lib', 'run-one.cjs'));
  const { runSeat } = require(path.join(bench, 'lib', 'stub-seat.cjs'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-shape-'));
  const res = path.join(dir, 'results');
  const seatDir = path.join(res, 'quibi-replay', 'split-1', 'seats', 'demand');
  fs.mkdirSync(seatDir, { recursive: true });
  fs.writeFileSync(path.join(seatDir, 'parsed.json'), JSON.stringify({
    ok: true, value: { foo: 1 }, verdictLeak: false
  }) + '\n');
  const roles = [];
  const result = await runOne({
    res,
    dataset: config.loadDataset(),
    idea: 'quibi-replay',
    arm: 'split',
    n: 1,
    syc: '',
    stub: true,
    timeoutSeconds: 30,
    fetchPage: async () => ({ status: 200, text: '', error: '' }),
    runner: async spec => {
      roles.push(spec.role);
      return runSeat(spec);
    }
  });
  assert.equal(result.ok, true, result.error);
  assert.ok(roles.includes('demand'));
  const saved = JSON.parse(fs.readFileSync(path.join(seatDir, 'parsed.json'), 'utf8'));
  assert.equal(saved.ok, true);
  assert.ok(Array.isArray(saved.value.demand_signals));
  const score = JSON.parse(fs.readFileSync(path.join(res, 'quibi-replay', 'split-1', 'score.json'), 'utf8'));
  assert.equal(score.status, 'OK');
});

test('deleting INVALID.txt lets the next launch rerun the crashed rep', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-resume-'));
  const died = run(dir, {
    OC_VET_SPLIT_STUB: '1',
    HARNESS_CRASH: '1',
    TASKS: 'quibi-replay',
    RUNS: '1',
    SYCOPHANCY: '0'
  });
  assert.notEqual(died.status, 0, died.stdout + died.stderr);
  const res = path.join(dir, 'bench', 'results');
  assert.equal(fs.existsSync(path.join(res, 'STOP')), true);
  fs.unlinkSync(path.join(res, 'INVALID.txt'));
  const again = run(dir, {
    OC_VET_SPLIT_STUB: '1',
    TASKS: 'quibi-replay',
    RUNS: '1',
    SYCOPHANCY: '0'
  });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  const score = JSON.parse(fs.readFileSync(path.join(res, 'quibi-replay', 'split-1', 'score.json'), 'utf8'));
  assert.equal(score.status, 'OK');
  const summaryMd = fs.readFileSync(path.join(dir, 'bench', 'summary.md'), 'utf8');
  assert.match(summaryMd, /Exact verdicts: 1\/1/);
  assert.equal(fs.existsSync(path.join(res, 'STOP')), false);
});

test('PARALLEL must be an integer of 1 or more', () => {
  for (const value of ['0', 'abc']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-split-par-'));
    const result = run(dir, { PARALLEL: value, PREFLIGHT_ONLY: '1' });
    assert.notEqual(result.status, 0, value);
    assert.match(result.stdout + result.stderr, /PARALLEL must be an integer of 1 or more/);
    assert.equal(fs.existsSync(path.join(dir, 'bench', 'results', 'plan.json')), false);
  }
});

test('the shell scripts parse', () => {
  for (const file of ['run.sh', 'rescore.sh', 'lib/complete.sh']) {
    const result = spawnSync('bash', ['-n', path.join(bench, file)], { encoding: 'utf8' });
    assert.equal(result.status, 0, file + result.stderr);
  }
});
