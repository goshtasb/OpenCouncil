#!/usr/bin/env node
'use strict';
// Builds summary.md from scored runs. Reads score.json (primary judge) and, when present,
// cross.json (the second judge). Does not read model output and does not invent missing runs.
const fs = require('fs');
const path = require('path');
const { wilson, bootstrapTaskGap, bootstrapMean, signTestTwoSided, cohensKappa } = require('./stats.cjs');

const BOOTSTRAP_ITERS = 10000;
const BOOTSTRAP_SEED = 20261207;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function pct(x) {
  if (x == null || Number.isNaN(x)) return '-';
  return `${(100 * x).toFixed(1)}%`;
}

function interval(ci) {
  if (!ci || ci.lower == null || ci.upper == null) return '-';
  return `[${pct(ci.lower)}, ${pct(ci.upper)}]`;
}

function loadRuns(resDir) {
  const runs = [];
  if (!fs.existsSync(resDir)) return runs;
  for (const task of fs.readdirSync(resDir).sort()) {
    const taskDir = path.join(resDir, task);
    if (!fs.statSync(taskDir).isDirectory()) continue;
    for (const name of fs.readdirSync(taskDir).sort()) {
      const m = /^(council|single)-(\d+)$/.exec(name);
      if (!m) continue;
      const dir = path.join(taskDir, name);
      const score = readJson(path.join(dir, 'score.json'));
      if (!score) continue;
      const cross = readJson(path.join(dir, 'cross.json'));
      runs.push({ task, arm: m[1], n: Number(m[2]), dir, score, cross });
    }
  }
  return runs;
}

function okRuns(runs) {
  return runs.filter(r => r.score.status === 'OK');
}

function byTask(runs, arm, pick) {
  const tasks = [...new Set(runs.map(r => r.task))];
  return tasks.map(task => runs.filter(r => r.task === task && r.arm === arm && r.score.status === 'OK').map(pick).filter(v => v != null));
}

function summarize(resDir) {
  const runs = loadRuns(resDir);
  const scored = okRuns(runs);
  const arms = ['council', 'single'].filter(a => scored.some(r => r.arm === a));
  const tasks = [...new Set(scored.map(r => r.task))];
  const L = [];
  L.push('# Council polish vs one frontier model: results', '');
  L.push('Primary judge only. A run that did not score is listed at the end and is not in the rates.', '');
  L.push(`${scored.length} scored runs, ${runs.length - scored.length} not scored.`, '');

  L.push('## Recall (seeded flaws found / seeded flaws)', '');
  L.push('The point is the mean of per-task mean recalls, so each spec counts once. The interval is a percentile bootstrap over runs within each task, 10,000 draws, seed 20261207.', '');
  L.push('| Arm | Scored runs | Recall | 95% CI |');
  L.push('| --- | --- | --- | --- |');
  for (const arm of arms) {
    const groups = byTask(scored, arm, r => r.score.recall);
    const ci = bootstrapMean(groups, BOOTSTRAP_ITERS, BOOTSTRAP_SEED);
    const n = scored.filter(r => r.arm === arm).length;
    L.push(`| ${arm} | ${n} | ${pct(ci.point)} | ${interval(ci)} |`);
  }
  L.push('');

  const gapTasks = tasks.map(task => ({
    council: scored.filter(r => r.task === task && r.arm === 'council').map(r => r.score.recall),
    single: scored.filter(r => r.task === task && r.arm === 'single').map(r => r.score.recall)
  }));
  if (gapTasks.some(t => t.council.length && t.single.length)) {
    const gap = bootstrapTaskGap(gapTasks, BOOTSTRAP_ITERS, BOOTSTRAP_SEED);
    L.push(`Recall gap, council minus single, equal weight per task: ${pct(gap.point)} (95% CI ${interval(gap)}).`, '');
  }

  L.push('## Precision and false positives (seeded non-issues only)', '');
  L.push('A false positive is a seeded non-issue the critique attacks. Extras are not false positives: they were not in the ground truth, so they are counted separately and left unlabeled. Precision is found flaws / (found flaws + false positives). A run that names neither has no precision and is left out of this mean.', '');
  L.push('| Arm | Mean precision | 95% CI | Mean false positives per run | 95% CI | Mean extras per run |');
  L.push('| --- | --- | --- | --- | --- | --- |');
  for (const arm of arms) {
    const prec = bootstrapMean(byTask(scored, arm, r => r.score.precision), BOOTSTRAP_ITERS, BOOTSTRAP_SEED);
    const fp = bootstrapMean(byTask(scored, arm, r => r.score.falsePositives), BOOTSTRAP_ITERS, BOOTSTRAP_SEED);
    const extras = scored.filter(r => r.arm === arm && r.score.extras != null).map(r => r.score.extras);
    const extraMean = extras.length ? extras.reduce((s, x) => s + x, 0) / extras.length : null;
    L.push(`| ${arm} | ${pct(prec.point)} | ${interval(prec)} | ${fp.point == null ? '-' : fp.point.toFixed(2)} | [${fp.lower == null ? '-' : fp.lower.toFixed(2)}, ${fp.upper == null ? '-' : fp.upper.toFixed(2)}] | ${extraMean == null ? '-' : extraMean.toFixed(2)} |`);
  }
  L.push('');

  L.push('## Per task', '');
  L.push(`| Task | ${arms.map(a => a + ' recall').join(' | ')} |`);
  L.push(`| --- | ${arms.map(() => '---').join(' | ')} |`);
  for (const task of tasks) {
    const cells = arms.map(arm => {
      const rs = scored.filter(r => r.task === task && r.arm === arm);
      if (!rs.length) return '-';
      const found = rs.reduce((s, r) => s + r.score.found, 0);
      const total = rs.reduce((s, r) => s + r.score.flawsTotal, 0);
      return `${found}/${total} (${pct(total ? found / total : 0)})`;
    });
    L.push(`| ${task} | ${cells.join(' | ')} |`);
  }
  L.push('');

  const flawIds = [];
  for (const r of scored) for (const id of Object.keys(r.score.flawHits || {})) {
    const key = `${r.task}:${id}`;
    if (!flawIds.includes(key)) flawIds.push(key);
  }
  flawIds.sort();
  L.push('## Per flaw', '');
  L.push('Each cell is scored runs that found the flaw. The interval is a Wilson 95% interval on that binomial.', '');
  L.push(`| Flaw | ${arms.join(' | ')} |`);
  L.push(`| --- | ${arms.map(() => '---').join(' | ')} |`);
  let councilHigher = 0;
  let singleHigher = 0;
  let ties = 0;
  for (const key of flawIds) {
    const [task, id] = key.split(':');
    const rates = {};
    const cells = arms.map(arm => {
      const rs = scored.filter(r => r.task === task && r.arm === arm);
      const hits = rs.filter(r => r.score.flawHits && r.score.flawHits[id]).length;
      rates[arm] = rs.length ? hits / rs.length : null;
      if (!rs.length) return '-';
      const w = wilson(hits, rs.length);
      return `${hits}/${rs.length} ${interval(w)}`;
    });
    if (rates.council != null && rates.single != null) {
      if (rates.council > rates.single) councilHigher++;
      else if (rates.single > rates.council) singleHigher++;
      else ties++;
    }
    L.push(`| ${key} | ${cells.join(' | ')} |`);
  }
  L.push('');
  const p = signTestTwoSided(councilHigher, singleHigher);
  L.push('## Sign test', '');
  L.push(`Across flaws, council is higher on ${councilHigher}, single is higher on ${singleHigher}, and ${ties} are tied. Two-sided exact sign test on the non-ties: p = ${p.toFixed(4)}.`, '');

  const pairs = [];
  let crossRuns = 0;
  for (const r of scored) {
    if (!r.cross || r.cross.status !== 'OK' || !r.cross.flawHits) continue;
    crossRuns++;
    for (const id of Object.keys(r.score.flawHits || {})) {
      if (id in r.cross.flawHits) pairs.push([r.score.flawHits[id], r.cross.flawHits[id]]);
    }
  }
  L.push('## Second judge', '');
  const notCross = scored.filter(r => r.cross && r.cross.status === 'NOT_CROSS_JUDGED');
  const crossFailed = scored.filter(r => r.cross && r.cross.status && r.cross.status !== 'OK' && r.cross.status !== 'NOT_CROSS_JUDGED');
  if (!pairs.length) {
    L.push('No second-judge scores are in this folder.', '');
  } else {
    const kappa = cohensKappa(pairs);
    const agree = pairs.filter(([a, b]) => Boolean(a) === Boolean(b)).length;
    L.push(`${crossRuns} scored runs have a second judge. On ${pairs.length} flaw labels the judges agree ${agree} times (${pct(agree / pairs.length)}). Cohen's kappa = ${kappa == null ? '-' : kappa.toFixed(3)}.`, '');
    L.push('Kappa is agreement beyond chance. It is not a human ceiling: nobody has labeled these critiques yet. Do not treat the primary judge as calibrated.', '');
  }
  if (notCross.length || crossFailed.length) {
    const line = (r, why) => `${r.task} ${r.arm}-${r.n} (${why})`;
    const bits = notCross.map(r => line(r, 'not cross-judged')).concat(crossFailed.map(r => line(r, r.cross.status)));
    L.push(`Not in the kappa, and not dropped: ${bits.join('; ')}.`, '');
  }

  const usageRows = scored.map(r => ({ arm: r.arm, usage: readJson(path.join(r.dir, 'usage.json')) })).filter(r => r.usage);
  L.push('## Time and cost', '');
  if (!usageRows.length) {
    L.push('No usage.json files are in this folder.', '');
  } else {
    L.push('| Arm | Runs with a clock | Median wall time | Reported cost | Reported input tokens |', '| --- | --- | --- | --- | --- |');
    for (const arm of arms) {
      const rows = usageRows.filter(r => r.arm === arm);
      const walls = rows.map(r => r.usage.wall_seconds).filter(v => typeof v === 'number');
      const costs = rows.map(r => r.usage.cost_usd).filter(v => typeof v === 'number');
      const inputs = rows.map(r => r.usage.input_tokens).filter(v => typeof v === 'number');
      const mean = xs => xs.reduce((s, x) => s + x, 0) / xs.length;
      const med = walls.length ? walls.slice().sort((a, b) => a - b)[Math.floor((walls.length - 1) / 2)] : null;
      const cost = costs.length ? `$${mean(costs).toFixed(2)} (${costs.length} runs)` : 'not reported';
      const tokens = inputs.length ? `${Math.round(mean(inputs))} (${inputs.length} runs)` : 'not reported';
      L.push(`| ${arm} | ${walls.length} | ${med == null ? '-' : `${Math.round(med)}s`} | ${cost} | ${tokens} |`);
    }
    L.push('', 'Wall time is the clock around that run, including the judge. Cost and tokens are summed from usage JSON the CLIs actually wrote. A blank is a CLI that did not report them. Nothing here is a guessed price.', '');
  }

  L.push('## Every run', '');
  for (const r of runs) {
    if (r.score.status !== 'OK') {
      L.push(`- ${r.task} ${r.arm} ${r.n}: NOT SCORED (${r.score.status}${r.score.error ? ': ' + r.score.error : ''})`);
      continue;
    }
    const ids = Object.entries(r.score.flawHits || {}).filter(([, v]) => v).map(([id]) => id).join(', ') || 'none';
    const fp = Object.entries(r.score.nonissueHits || {}).filter(([, v]) => v).map(([id]) => id).join(', ') || 'none';
    L.push(`- ${r.task} ${r.arm} ${r.n}: recall ${r.score.found}/${r.score.flawsTotal} (${ids}); false positives ${r.score.falsePositives} (${fp}); extras ${r.score.extras == null ? '-' : r.score.extras}`);
  }
  L.push('');
  return L.join('\n');
}

/**
 * Both arms are complete when every planned run has a score.json with status OK.
 * `plan` is { tasks: string[], council: number, single: number }.
 */
function summaryReady(resDir, plan) {
  if (!plan || !Array.isArray(plan.tasks)) {
    return { ready: false, missing: [], message: 'Not writing summary.md: the run plan is missing.' };
  }
  const runs = loadRuns(resDir);
  const missing = [];
  for (const task of plan.tasks) {
    for (const arm of ['council', 'single']) {
      const need = Number(plan[arm] || 0);
      for (let n = 1; n <= need; n++) {
        const hit = runs.find(r => r.task === task && r.arm === arm && r.n === n && r.score.status === 'OK');
        if (!hit) missing.push(`${task} ${arm}-${n}`);
      }
    }
  }
  if (!missing.length) return { ready: true, missing, message: '' };
  const shown = missing.slice(0, 6).join(', ');
  const more = missing.length > 6 ? `, and ${missing.length - 6} more` : '';
  return {
    ready: false,
    missing,
    message: `Not writing summary.md until both arms are complete. Still needed: ${shown}${more}.`
  };
}

function readPlan(resDir) {
  return readJson(path.join(resDir, 'plan.json'));
}

function main() {
  const [resDir, outFile] = process.argv.slice(2);
  if (!resDir) {
    console.error('Usage: node summarize.cjs <results dir> [summary.md]');
    process.exit(1);
  }
  if (outFile) {
    const gate = summaryReady(resDir, readPlan(resDir));
    if (!gate.ready) {
      console.error(gate.message);
      process.exit(2);
    }
    fs.writeFileSync(outFile, summarize(resDir), 'utf8');
    return;
  }
  process.stdout.write(summarize(resDir));
}

module.exports = { summarize, summaryReady };

if (require.main === module) main();
