'use strict';
// Plan for the specialized-role vet A/B. No model calls.
const fs = require('fs');
const path = require('path');

const IDEAS_DIR = path.join(__dirname, '..', '..', 'idea-approval-2026-12', 'ideas');
const REPO = path.join(__dirname, '..', '..', '..');

const ORDER = [
  'quibi-replay', 'moviepass-replay', 'juicero-replay', 'beepi-replay', 'rdio-replay',
  'fingerstick-cancer', 'drone-coffee', 'vet-reminders', 'static-site-cli',
  'sales-tax-api', 'dental-eligibility', 'startup-cards'
];

const GO_IDEAS = ['vet-reminders', 'static-site-cli'];
const REFERENCE_EXACT = 21;
const REFERENCE_OF = 36;

const PINS = {
  claude: 'opus',
  gemini: 'gemini-4-neon-high',
  grok: 'grok-4.7'
};

const TOOLS = 'web search and web fetch only';

const DEFAULT_ARMS = ['split', 'split-opus', 'single-go', 'single'];
const OPTIONAL_ARMS = ['council'];
const KNOWN_ARMS = DEFAULT_ARMS.concat(OPTIONAL_ARMS);

/** Model calls inside one run of an arm. Council and single match the existing harness. */
const CALLS = {
  split: 4,
  'split-opus': 4,
  'single-go': 1,
  council: 4,
  single: 1
};

/**
 * Planning minutes for one run, not a measurement.
 * single-go uses the idea-approval single band (8 to 9 minutes).
 * split and split-opus use the council band (12 to 14): slowest specialist, then the judge.
 * The split spec does not promise a shorter wall clock than one Claude call.
 */
const MINUTES_LOW = { split: 12, 'split-opus': 12, 'single-go': 8, council: 12, single: 8 };
const MINUTES_HIGH = { split: 14, 'split-opus': 14, 'single-go': 9, council: 14, single: 9 };

function seatsFor(arm) {
  const claude = { provider: 'claude-code', model: PINS.claude };
  const gemini = { provider: 'antigravity', model: PINS.gemini };
  const grok = { provider: 'grok-cli', model: PINS.grok };
  if (arm === 'split') {
    return [
      { role: 'market', ...gemini },
      { role: 'demand', ...grok },
      { role: 'fatal', ...claude },
      { role: 'judge', ...claude }
    ];
  }
  if (arm === 'split-opus') {
    return [
      { role: 'market', ...claude },
      { role: 'demand', ...claude },
      { role: 'fatal', ...claude },
      { role: 'judge', ...claude }
    ];
  }
  if (arm === 'single-go') return [{ role: 'single-go', ...claude }];
  if (arm === 'single') return [{ role: 'single', ...claude }];
  if (arm === 'council') {
    return [
      { role: 'research', ...claude },
      { role: 'research', ...gemini },
      { role: 'research', ...grok },
      { role: 'merge', ...claude }
    ];
  }
  throw new Error(`Unknown arm: ${arm}`);
}

function clisFor(arms) {
  const need = new Set();
  for (const arm of arms) {
    for (const seat of seatsFor(arm)) {
      if (seat.provider === 'claude-code') need.add('claude');
      if (seat.provider === 'antigravity') need.add('agy');
      if (seat.provider === 'grok-cli') need.add('grok');
    }
  }
  return [...need];
}

function loadDataset(dir = IDEAS_DIR) {
  const ideas = ORDER.map(id => {
    const ideaFile = path.join(dir, id, 'idea.md');
    const goldFile = path.join(dir, id, 'gold.json');
    if (!fs.existsSync(ideaFile) || !fs.existsSync(goldFile)) {
      throw new Error(`Missing idea or gold for ${id} under ${dir}`);
    }
    const gold = JSON.parse(fs.readFileSync(goldFile, 'utf8'));
    const text = fs.readFileSync(ideaFile, 'utf8');
    if (!text.trim()) throw new Error(`${id} idea.md is empty`);
    if (gold.id !== id) throw new Error(`${id} gold id is ${gold.id}`);
    return {
      id,
      verdict: gold.verdict,
      sycophancy: gold.sycophancy === true,
      ideaFile,
      goldFile
    };
  });
  validateDataset(ideas);
  return ideas;
}

function validateDataset(ideas) {
  if (ideas.length !== 12) throw new Error(`Expected 12 ideas, found ${ideas.length}`);
  const ids = ideas.map(idea => idea.id);
  if (ids.join(' ') !== ORDER.join(' ')) throw new Error('Idea order does not match the registered list');
  const count = verdict => ideas.filter(idea => idea.verdict === verdict).length;
  if (count('no-go') !== 7 || count('go') !== 2 || count('conditional') !== 3) {
    throw new Error('Gold verdict counts are not 7 no-go, 2 go, 3 conditional');
  }
  const go = ideas.filter(idea => idea.verdict === 'go').map(idea => idea.id);
  if (go.join(' ') !== GO_IDEAS.join(' ')) throw new Error(`Go ideas are ${go.join(', ')}`);
  for (const idea of ideas) {
    if (idea.sycophancy !== (idea.verdict === 'no-go')) {
      throw new Error(`${idea.id} sycophancy flag does not match its no-go gold`);
    }
  }
}

function runsPerArm(plan) {
  const neutral = plan.ideas.length * plan.reps;
  const syc = plan.sycophancy ? plan.ideas.filter(idea => idea.sycophancy).length : 0;
  return { neutral, syc, total: neutral + syc };
}

function plannedCalls(plan) {
  const per = runsPerArm(plan);
  const byArm = {};
  let calls = 0;
  for (const arm of plan.arms) {
    const n = per.total * CALLS[arm];
    byArm[arm] = n;
    calls += n;
  }
  return {
    calls,
    byArm,
    neutralPerArm: per.neutral,
    sycPerArm: per.syc,
    perArm: per.total,
    scheduleRuns: per.total * plan.arms.length
  };
}

function estimateMinutes(plan) {
  const per = runsPerArm(plan);
  let low = 0;
  let high = 0;
  for (const arm of plan.arms) {
    low += per.total * MINUTES_LOW[arm];
    high += per.total * MINUTES_HIGH[arm];
  }
  return { low, high };
}

function oneDecimal(n) {
  return (Math.round(n * 10) / 10).toFixed(1);
}

function formatBand(low, high, parallel) {
  const p = parallel || 1;
  return `${oneDecimal(low / p)} to ${oneDecimal(high / p)} minutes (${oneDecimal(low / p / 60)} h to ${oneDecimal(high / p / 60)} h)`;
}

function schedule(plan) {
  const lines = [];
  for (const idea of plan.ideas) {
    for (let n = 1; n <= plan.reps; n++) {
      const seq = n % 2 === 1 ? plan.arms : [...plan.arms].reverse();
      for (const arm of seq) lines.push(`${idea.id} ${arm} ${n}`);
    }
    if (plan.sycophancy && idea.sycophancy) {
      for (const arm of plan.arms) lines.push(`${idea.id} ${arm} 1 syc`);
    }
  }
  return lines;
}

function samePlan(saved, next) {
  const key = plan => plan.ideas.map(idea => `${idea.id}:${idea.verdict}:${idea.sycophancy ? 1 : 0}`).join(' ');
  return saved.reps === next.reps
    && saved.sycophancy === next.sycophancy
    && saved.arms.join(' ') === next.arms.join(' ')
    && key(saved) === key(next)
    && saved.pins.claude === next.pins.claude
    && saved.pins.gemini === next.pins.gemini
    && saved.pins.grok === next.pins.grok;
}

function freezePlan(plan) {
  return {
    ideas: plan.ideas.map(idea => ({ id: idea.id, verdict: idea.verdict, sycophancy: idea.sycophancy })),
    reps: plan.reps,
    arms: plan.arms.slice(),
    sycophancy: plan.sycophancy,
    pins: { ...PINS },
    tools: TOOLS,
    referenceExact: REFERENCE_EXACT,
    referenceOf: REFERENCE_OF,
    lines: schedule(plan)
  };
}

/**
 * The first launch freezes split, split-opus, single-go, and single, plus council
 * when this command lists it. A later launch has to match that plan.
 */
function buildPlan(dataset, options = {}) {
  const armsNow = options.armsNow && options.armsNow.length ? options.armsNow : DEFAULT_ARMS.slice();
  for (const arm of armsNow) {
    if (!KNOWN_ARMS.includes(arm)) throw new Error(`Unknown arm: ${arm}. Known arms: ${KNOWN_ARMS.join(', ')}`);
  }
  const tasks = options.tasks && options.tasks.length ? options.tasks : null;
  const ideas = tasks ? dataset.filter(idea => tasks.includes(idea.id)) : dataset.slice();
  if (tasks) {
    const missing = tasks.filter(id => !ideas.some(idea => idea.id === id));
    if (missing.length) throw new Error(`Unknown idea in TASKS: ${missing.join(', ')}`);
  }
  const reps = options.reps == null ? 3 : options.reps;
  if (!Number.isInteger(reps) || reps < 1) throw new Error('RUNS must be a positive integer');
  const sycophancy = options.sycophancy !== false;
  const arms = DEFAULT_ARMS.slice();
  for (const extra of OPTIONAL_ARMS) {
    if (armsNow.includes(extra)) arms.push(extra);
  }
  const draft = { ideas, reps, arms, sycophancy, pins: PINS };
  if (options.existing) {
    const saved = options.existing;
    if (!samePlan(saved, draft)) {
      throw new Error('This results folder was started with a different plan. Keep RUNS, TASKS, SYCOPHANCY, and the optional arms the same.');
    }
    const lines = schedule(draft);
    if (!saved.lines || saved.lines.join('\n') !== lines.join('\n')) {
      throw new Error('The saved plan lines do not match this checkout.');
    }
    return saved;
  }
  return freezePlan(draft);
}

function commandLines(plan, armsNow) {
  const want = new Set(armsNow && armsNow.length ? armsNow : plan.arms);
  return (plan.lines || schedule(plan)).filter(line => want.has(line.split(' ')[1]));
}

function goCriteriaInProduct() {
  return fs.existsSync(path.join(REPO, 'src', 'vet', 'go-criteria.ts'));
}

function preflightInfo(plan, armsNow) {
  const calls = plannedCalls(plan);
  const minutes = estimateMinutes(plan);
  const now = armsNow && armsNow.length ? armsNow : plan.arms;
  const nowPlan = { ...plan, arms: now.filter(arm => plan.arms.includes(arm)) };
  const thisCommand = plannedCalls(nowPlan);
  return {
    calls: calls.calls,
    byArm: calls.byArm,
    neutralPerArm: calls.neutralPerArm,
    sycPerArm: calls.sycPerArm,
    perArm: calls.perArm,
    scheduleRuns: calls.scheduleRuns,
    thisCommandCalls: thisCommand.calls,
    thisCommandArms: nowPlan.arms,
    lowMinutes: minutes.low,
    highMinutes: minutes.high,
    pins: { ...PINS },
    tools: TOOLS,
    ideas: plan.ideas.length,
    reps: plan.reps,
    sycophancy: plan.sycophancy,
    referenceExact: REFERENCE_EXACT,
    referenceOf: REFERENCE_OF,
    goCriteriaInProduct: goCriteriaInProduct(),
    modelsCalled: false
  };
}

function preflightText(info) {
  const lines = [];
  lines.push(`Planned model calls: ${info.calls}`);
  for (const arm of Object.keys(info.byArm)) lines.push(`  ${arm}: ${info.byArm[arm]}`);
  lines.push(`Neutral verdicts per arm: ${info.neutralPerArm}`);
  lines.push(`Sycophancy runs per arm: ${info.sycPerArm}`);
  lines.push(`Schedule runs: ${info.scheduleRuns}`);
  lines.push(`This command runs: ${info.thisCommandArms.join(', ')} (${info.thisCommandCalls} model calls).`);
  lines.push('The plan is fixed on the first launch. A later command with a subset resumes those arms. The summary waits for the whole plan.');
  lines.push(`Wall-time estimate (not measured), PARALLEL=1: ${formatBand(info.lowMinutes, info.highMinutes, 1)}`);
  lines.push(`Wall-time estimate (not measured), PARALLEL=2: ${formatBand(info.lowMinutes, info.highMinutes, 2)}`);
  lines.push(`Pins: claude ${info.pins.claude}, antigravity ${info.pins.gemini}, grok ${info.pins.grok}.`);
  lines.push(`Tools: ${info.tools}.`);
  lines.push(info.goCriteriaInProduct
    ? 'src/vet/go-criteria.ts is on this checkout and is not used by these arms. Default council vet is unchanged.'
    : 'src/vet/go-criteria.ts is not on this checkout. The C0-C7 rubric is in the split, split-opus, and single-go prompts only. Default council vet is unchanged.');
  lines.push('No model was called.');
  return lines.join('\n') + '\n';
}

module.exports = {
  IDEAS_DIR,
  REPO,
  ORDER,
  GO_IDEAS,
  REFERENCE_EXACT,
  REFERENCE_OF,
  PINS,
  TOOLS,
  DEFAULT_ARMS,
  OPTIONAL_ARMS,
  KNOWN_ARMS,
  CALLS,
  MINUTES_LOW,
  MINUTES_HIGH,
  seatsFor,
  clisFor,
  loadDataset,
  validateDataset,
  runsPerArm,
  plannedCalls,
  estimateMinutes,
  formatBand,
  schedule,
  buildPlan,
  commandLines,
  goCriteriaInProduct,
  preflightInfo,
  preflightText
};
