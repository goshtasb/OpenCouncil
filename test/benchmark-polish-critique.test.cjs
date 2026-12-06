// The idea-critique benchmark: seeded flaws, blind text, evidence-checked grades,
// bootstrap intervals. No model is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BENCH = path.join(__dirname, '..', 'benchmarks', 'polish-critique-2026-12');
const { wilson, bootstrapTaskGap, signTestTwoSided, cohensKappa } = require(path.join(BENCH, 'lib', 'stats.cjs'));
const { councilBlind } = require(path.join(BENCH, 'lib', 'blind.cjs'));
const { scoreJudge } = require(path.join(BENCH, 'lib', 'judge.cjs'));
const { summarize, summaryReady } = require(path.join(BENCH, 'lib', 'summarize.cjs'));
const { limitMessage } = require(path.join(BENCH, 'lib', 'limit-message.cjs'));

test('Wilson intervals match the closed form', () => {
  const twoOfThree = wilson(2, 3);
  assert.ok(Math.abs(twoOfThree.lower - 0.20765495512648788) < 1e-12);
  assert.ok(Math.abs(twoOfThree.upper - 0.9385096847238393) < 1e-12);
  const eightyOne = wilson(81, 100);
  assert.ok(Math.abs(eightyOne.lower - 0.7222097592919214) < 1e-12);
  assert.ok(Math.abs(eightyOne.upper - 0.8748534600729575) < 1e-12);
  assert.equal(wilson(0, 10).lower, 0);
  assert.equal(wilson(10, 10).upper, 1);
});

test('the bootstrap repeats with the same seed, and the point is the observed gap', () => {
  const tasks = [
    { council: [1, 0.5], single: [0, 0.5] },
    { council: [1], single: [0, 0] }
  ];
  const first = bootstrapTaskGap(tasks, 400, 20261206);
  const again = bootstrapTaskGap(tasks, 400, 20261206);
  assert.deepEqual(first, again);
  // Task means: (0.75 - 0.25) and (1 - 0). Equal weight: 0.75.
  assert.ok(Math.abs(first.point - 0.75) < 1e-12);
  assert.ok(first.lower <= first.point && first.point <= first.upper);
  // A less discrete sample, so two seeds do not land on the same percentiles by accident.
  const varied = [
    { council: [1, 0.8, 0.55, 0.2, 0], single: [0.9, 0.4, 0.35, 0.1, 0.05] },
    { council: [0.7, 0.66, 0.33, 0.1], single: [0.5, 0.48, 0.2, 0] }
  ];
  const seeded = bootstrapTaskGap(varied, 800, 20261206);
  const otherSeed = bootstrapTaskGap(varied, 800, 7);
  assert.deepEqual(seeded, bootstrapTaskGap(varied, 800, 20261206));
  assert.notDeepEqual(seeded, otherSeed);
});

test('the sign test treats a tie as no evidence, and kappa is 1 when judges match', () => {
  assert.equal(signTestTwoSided(3, 3), 1);
  assert.ok(signTestTwoSided(10, 0) < 0.01);
  assert.equal(cohensKappa([[true, true], [false, false], [true, true]]), 1);
  assert.ok(cohensKappa([[true, false], [false, true]]) < 0);
  assert.equal(cohensKappa([]), null);
});

test('the council text the judge sees has critic letters and no model names', () => {
  const text = councilBlind({
    critics: [
      {
        label: 'B',
        name: 'Claude (opus)',
        text: '## WEAKEST POINTS\nAs Claude I think last-write-wins drops edits, and Gemini would agree.\n\n## OPEN QUESTIONS\n1. Storage?\n'
      },
      {
        label: 'A',
        name: 'Grok (grok-4.6)',
        sections: { 'WEAKEST POINTS': 'Sessions never expire.', 'OPEN QUESTIONS': 'Who pays?' }
      }
    ],
    merged: '## POLISHED IDEA\nA fine editor.\n\n## WHAT CHANGED\n1. Dropped last-write-wins (B).\n\n## DISAGREEMENTS\nNone.\n\n## OPEN QUESTIONS FOR YOU\n1. Price?\n'
  });
  assert.doesNotMatch(text, /claude|gemini|grok|opus|fable|antigravity|openai/i);
  assert.match(text, /## Critic A, weakest points/);
  assert.ok(text.indexOf('## Critic A') < text.indexOf('## Critic B'));
  assert.match(text, /Sessions never expire/);
  assert.match(text, /Dropped last-write-wins/);
  assert.doesNotMatch(text, /A fine editor/);
  assert.doesNotMatch(text, /who was who/i);
});

test('a verdict counts only when its quote is in the critique', () => {
  const spec = { flaws: [{ id: 'F1' }, { id: 'F2' }], nonissues: [{ id: 'N1' }] };
  const critique = 'The last-write-wins rule silently drops one user\'s edits when two people type.';
  const raw = JSON.stringify({
    flaws: [
      { id: 'F1', found: true, quote: 'last-write-wins rule silently drops' },
      { id: 'F2', found: true, quote: 'this quote was never written in the critique' }
    ],
    nonissues: [{ id: 'N1', attacked: true, quote: 'syntax highlighting is a mistake and should go' }],
    extras: 2
  });
  const score = scoreJudge(raw, critique, spec);
  assert.equal(score.status, 'OK');
  assert.equal(score.flawHits.F1, true);
  assert.equal(score.flawHits.F2, false, 'a quote that is not in the critique is not a find');
  assert.equal(score.found, 1);
  assert.equal(score.falsePositives, 0, 'a non-issue attack whose quote is absent does not count');
  assert.equal(score.precision, 1);
  assert.equal(score.extras, 2);
  const empty = scoreJudge('no json here', critique, spec);
  assert.equal(empty.status, 'ERROR');
});

test('five specs, 21 flaws, and the answer key is not pasted into the spec', () => {
  const tasksDir = path.join(BENCH, 'tasks');
  const tasks = fs.readdirSync(tasksDir).filter(name => fs.existsSync(path.join(tasksDir, name, 'flaws.json')));
  assert.equal(tasks.length, 5);
  let flaws = 0;
  for (const task of tasks) {
    const spec = fs.readFileSync(path.join(tasksDir, task, 'spec.md'), 'utf8');
    const data = JSON.parse(fs.readFileSync(path.join(tasksDir, task, 'flaws.json'), 'utf8'));
    assert.ok(data.flaws.length >= 3, task);
    assert.equal(data.nonissues.length, 2, task);
    flaws += data.flaws.length;
    for (const item of data.nonissues) {
      assert.ok(spec.includes(item.claim), `${task} ${item.id} is not a claim in the spec`);
    }
    for (const flaw of data.flaws) {
      const window = flaw.explanation.slice(40, 110);
      assert.ok(window.length >= 50, flaw.id);
      assert.ok(!spec.includes(window), `${task} ${flaw.id} leaks its explanation into the spec`);
    }
  }
  assert.equal(flaws, 21);
});

test('the summary grades only scored runs and prints intervals', () => {
  const res = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-sum-'));
  const write = (task, arm, n, score, cross) => {
    const dir = path.join(res, task, `${arm}-${n}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'score.json'), JSON.stringify(score));
    if (cross) fs.writeFileSync(path.join(dir, 'cross.json'), JSON.stringify(cross));
  };
  const hit = (found, attacked) => {
    const foundN = found.filter(Boolean).length;
    const fp = attacked.filter(Boolean).length;
    return {
      status: 'OK', flawsTotal: 2, found: foundN, recall: foundN / 2,
      falsePositives: fp, nonissuesTotal: 1,
      precision: (foundN + fp) ? foundN / (foundN + fp) : null,
      extras: 1,
      flawHits: { F1: found[0], F2: found[1] },
      nonissueHits: { N1: attacked[0] }
    };
  };
  write('alpha', 'council', 1, hit([true, true], [false]), { status: 'OK', flawHits: { F1: true, F2: false } });
  write('alpha', 'council', 2, hit([true, false], [false]));
  write('alpha', 'single', 1, hit([false, false], [true]));
  write('alpha', 'single', 2, { status: 'ERROR', error: 'judge failed' });
  const text = summarize(res);
  assert.match(text, /NOT SCORED \(ERROR: judge failed\)/);
  assert.match(text, /95% CI/);
  assert.match(text, /Cohen's kappa/);
  assert.match(text, /\| alpha \| 3\/4 \(75\.0%\) \| 0\/2 \(0\.0%\) \|/);
  assert.match(text, /false positives 1 \(N1\)/);
});

test('a Fable usage limit becomes one sentence, and a bad model id is not a limit', () => {
  const json = JSON.stringify({
    type: 'result',
    is_error: true,
    result: "You've hit your Fable limit. Resets at 10 AM PT."
  });
  assert.equal(limitMessage(json), 'limit hit, resets 10 AM PT');
  assert.equal(limitMessage('You\'ve hit your Fable limit until 10 AM PT tomorrow'), 'limit hit, resets 10 AM PT tomorrow');
  assert.equal(limitMessage('pick a different model'), '');
  assert.equal(limitMessage('{"result":"ok"}'), '');
});

test('summary.md waits until both arms are complete', () => {
  const res = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-gate-'));
  const plan = { tasks: ['alpha'], council: 1, single: 1 };
  const write = (arm, score) => {
    const dir = path.join(res, 'alpha', arm);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'score.json'), JSON.stringify(score));
  };
  write('council-1', { status: 'OK' });
  const partial = summaryReady(res, plan);
  assert.equal(partial.ready, false);
  assert.match(partial.message, /Not writing summary\.md until both arms are complete/);
  assert.ok(partial.missing.includes('alpha single-1'));
  fs.writeFileSync(path.join(res, 'plan.json'), JSON.stringify(plan));
  const summary = path.join(res, 'summary.md');
  assert.throws(() => execFileSync('node', [path.join(BENCH, 'lib', 'summarize.cjs'), res, summary], { stdio: 'pipe' }));
  assert.equal(fs.existsSync(summary), false);
  write('single-1', { status: 'OK' });
  assert.equal(summaryReady(res, plan).ready, true);
});

test('run.sh keeps Fable, splits the arms, and does not fall back', () => {
  execFileSync('bash', ['-n', path.join(BENCH, 'run.sh')], { stdio: 'pipe' });
  const source = fs.readFileSync(path.join(BENCH, 'run.sh'), 'utf8');
  assert.match(source, /SINGLE_CANDIDATES=\$\{SINGLE_CANDIDATES:-"claude-fable-5-2 fable"\}/);
  assert.match(source, /ARMS=\$\{ARMS:-"council single"\}/);
  assert.match(source, /will not substitute a weaker model/);
  assert.match(source, /limit-message\.cjs/);
  assert.doesNotMatch(source, /claude-opus-5-5/);
  assert.match(source, /claude-fable-5-2-xhigh is not a candidate/);
  const defaults = source.match(/SINGLE_CANDIDATES=\$\{SINGLE_CANDIDATES:-[^}]+\}/)[0];
  assert.doesNotMatch(defaults, /xhigh|opus/);
  const readme = fs.readFileSync(path.join(BENCH, 'README.md'), 'utf8');
  assert.match(readme, /arms may run at different times/i);
  assert.match(readme, /only when every planned council run and every planned single run has status OK/);
  assert.match(readme, /Superseded later the same day/);
  assert.match(readme, /claude-fable-5-2-xhigh/);
});
