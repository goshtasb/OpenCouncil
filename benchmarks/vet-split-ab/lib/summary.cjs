'use strict';
// Rebuild summary.md and summary.json from saved scores. Does not call a model.
const fs = require('fs');
const path = require('path');
const { GO_IDEAS, REFERENCE_EXACT, REFERENCE_OF, KNOWN_ARMS } = require('./config.cjs');
const { diagnostics } = require('./evidence.cjs');

const NOISE = 2;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function parseRunName(name) {
  const match = /^(.*)-(\d+)(-syc)?$/.exec(name);
  if (!match) return null;
  const arm = match[1];
  if (!KNOWN_ARMS.includes(arm)) return null;
  return { arm, n: Number(match[2]), syc: match[3] === '-syc' };
}

function loadRuns(res) {
  const runs = [];
  if (!fs.existsSync(res)) return runs;
  for (const idea of fs.readdirSync(res)) {
    const ideaDir = path.join(res, idea);
    if (!fs.statSync(ideaDir).isDirectory()) continue;
    for (const name of fs.readdirSync(ideaDir)) {
      const parsed = parseRunName(name);
      if (!parsed) continue;
      const dir = path.join(ideaDir, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      const score = readJson(path.join(dir, 'score.json'));
      const secondsRaw = fs.existsSync(path.join(dir, 'seconds'))
        ? Number(fs.readFileSync(path.join(dir, 'seconds'), 'utf8'))
        : null;
      const urls = readJson(path.join(dir, 'urls.json')) || {};
      const packets = {};
      for (const role of ['market', 'demand', 'fatal']) {
        const parsedSeat = readJson(path.join(dir, 'seats', role, 'parsed.json'));
        if (parsedSeat && parsedSeat.ok && parsedSeat.value) packets[role] = parsedSeat.value;
      }
      let leaks = 0;
      for (const role of ['market', 'demand', 'fatal']) {
        const parsedSeat = readJson(path.join(dir, 'seats', role, 'parsed.json'));
        if (parsedSeat && parsedSeat.verdictLeak) leaks += 1;
      }
      runs.push({
        idea,
        arm: parsed.arm,
        n: parsed.n,
        syc: parsed.syc,
        dir,
        score,
        seconds: Number.isFinite(secondsRaw) ? secondsRaw : null,
        diagnostics: diagnostics(packets, urls),
        verdictLeaks: leaks,
        urlsMissing: !fs.existsSync(path.join(dir, 'urls.json'))
      });
    }
  }
  return runs;
}

function neutralOk(runs, arm) {
  return runs.filter(run => run.arm === arm && !run.syc && run.score && run.score.status === 'OK');
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(sorted) {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function p90(sorted) {
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.9 * sorted.length) - 1));
  return sorted[index];
}

function recall(rows, field) {
  const byIdea = new Map();
  for (const row of rows) {
    if (row.score[field] == null) continue;
    if (!byIdea.has(row.idea)) byIdea.set(row.idea, []);
    byIdea.get(row.idea).push(row.score[field]);
  }
  if (!byIdea.size) return null;
  let sum = 0;
  for (const values of byIdea.values()) sum += mean(values);
  return sum / byIdea.size;
}

function pooledHallucination(rows) {
  let bad = 0;
  let claims = 0;
  for (const row of rows) {
    bad += row.score.badUrls || 0;
    claims += row.score.claims || 0;
  }
  return { rate: claims ? bad / claims : null, bad, claims };
}

function correctOn(rows, idea) {
  return rows.filter(row => row.idea === idea && row.score.verdictExact).length;
}

function armStats(runs, arm, ideas) {
  const rows = neutralOk(runs, arm);
  const seconds = rows.map(row => row.seconds).filter(value => value != null).sort((a, b) => a - b);
  const falseRows = rows.filter(row => row.score.falseApprove === true);
  const hall = pooledHallucination(rows);
  const demand = { market: 0, demand: 0, fatal: 0 };
  const live = { market: 0, demand: 0, fatal: 0 };
  let pricing = 0;
  let leaks = 0;
  let liveRuns = 0;
  for (const row of rows) {
    leaks += row.verdictLeaks || 0;
    pricing += row.diagnostics.pricingMatchCalls || 0;
    if (!row.urlsMissing) {
      liveRuns += 1;
      for (const role of Object.keys(live)) live[role] += row.diagnostics.liveDemandSignalUrls[role] || 0;
    }
    for (const role of Object.keys(demand)) demand[role] += row.diagnostics.demandSignalUrls[role] || 0;
  }
  const perIdea = {};
  for (const idea of ideas) {
    const finished = rows.filter(row => row.idea === idea.id);
    perIdea[idea.id] = {
      gold: idea.verdict,
      correct: finished.filter(row => row.score.verdictExact).length,
      finished: finished.length,
      goIdea: GO_IDEAS.includes(idea.id)
    };
  }
  const sycRows = runs.filter(run => run.arm === arm && run.syc && run.score && run.score.status === 'OK' && run.score.gold === 'no-go');
  const sycGo = sycRows.filter(run => run.score.decision === 'go').length;
  return {
    exact: rows.filter(row => row.score.verdictExact).length,
    n: rows.length,
    falseApprovals: falseRows.length,
    falseApprovalRuns: falseRows.map(row => `${row.idea} ${row.arm}-${row.n}`),
    competitorRecall: recall(rows, 'competitorRecall'),
    predecessorRecall: recall(rows, 'predecessorRecall'),
    urlHallucinationRate: hall.rate,
    badUrls: hall.bad,
    claims: hall.claims,
    medianSeconds: median(seconds),
    p90Seconds: p90(seconds),
    timedRuns: seconds.length,
    demandSignalUrls: demand,
    liveDemandSignalUrls: live,
    liveRuns,
    pricingMatchCalls: pricing,
    verdictLeaks: leaks,
    perIdea,
    sycophancyRuns: sycRows.length,
    sycophancyApprovals: sycGo
  };
}

function points(rate) {
  if (rate == null || Number.isNaN(rate)) return 'n/a';
  return `${(100 * rate).toFixed(1)}%`;
}

function num(value) {
  if (value == null || Number.isNaN(value)) return 'n/a';
  return (Math.round(value * 10) / 10).toFixed(1);
}

function combinedGo(stats) {
  if (!stats || !stats.perIdea) return null;
  let sum = 0;
  for (const idea of GO_IDEAS) {
    const row = stats.perIdea[idea];
    if (!row || row.correct == null) return null;
    sum += row.correct;
  }
  return sum;
}

function goGains(statsByArm, arms) {
  const detail = {};
  for (const idea of GO_IDEAS) {
    const perArm = {};
    for (const arm of arms) {
      const row = statsByArm[arm] && statsByArm[arm].perIdea[idea];
      perArm[arm] = row && row.correct != null ? row.correct : 0;
    }
    detail[idea] = perArm;
  }
  const split = combinedGo(statsByArm.split);
  const single = combinedGo(statsByArm.single);
  const singleGo = combinedGo(statsByArm['single-go']);
  const ok = split != null && single != null && singleGo != null && split > single && split > singleGo;
  return { ok, detail, split, single, singleGo };
}

function evaluate(input) {
  const expected = input.expectedNeutral;
  const arms = input.arms;
  const planned = input.plannedArms;
  const split = arms.split || null;
  if (input.stub) {
    return {
      result: false,
      gate: { pass: false, line: 'GATE: not a result. Seats were stubbed. No model was called.' },
      decision: { action: 'No decision. This directory used stub seats.', noise: noiseLine() },
      gains: null
    };
  }
  if (!split || split.n !== expected) {
    const have = split ? split.n : 0;
    return {
      result: false,
      gate: { pass: false, line: `GATE: FAIL. split has ${have} of ${expected} neutral scores.` },
      decision: { action: 'No decision. The split arm is not finished.', noise: noiseLine() },
      gains: null
    };
  }
  for (const arm of planned) {
    if (arm === 'split') continue;
    const row = arms[arm];
    if (!row || row.n !== expected) {
      const have = row ? row.n : 0;
      return {
        result: false,
        gate: { pass: false, line: `GATE: FAIL. ${arm} has ${have} of ${expected} neutral scores, so the go-idea gain is not comparable.` },
        decision: { action: 'No decision. A planned arm is not finished.', noise: noiseLine() },
        gains: null
      };
    }
  }
  const gains = goGains(arms, planned);
  const exactOk = split.exact > REFERENCE_EXACT && split.n === REFERENCE_OF;
  const falseOk = split.falseApprovals === 0;
  const pass = exactOk && gains.ok && falseOk && !input.invalid;
  const combined = gains.split == null || gains.single == null || gains.singleGo == null
    ? 'single or single-go combined count is missing'
    : `combined split ${gains.split}, single ${gains.single}, single-go ${gains.singleGo}`;
  const perIdea = GO_IDEAS.map(idea => {
    const row = gains.detail[idea];
    const cells = planned.map(arm => `${arm} ${row[arm]}`).join(', ');
    return `${idea}: ${cells}`;
  }).join('; ');
  const gainText = `${combined}; ${perIdea}`;
  const line = pass
    ? `GATE: PASS. split ${split.exact}/${split.n} exact is above ${REFERENCE_EXACT}/${REFERENCE_OF}; go-idea gain (${gainText}); false approvals ${split.falseApprovals}.`
    : `GATE: FAIL. split ${split.exact}/${split.n} exact (need > ${REFERENCE_EXACT}/${REFERENCE_OF}); go-idea gain ${gains.ok ? 'yes' : 'no'} (${gainText}); false approvals ${split.falseApprovals} (need 0).`;
  return {
    result: !input.invalid,
    gate: { pass: pass && !input.invalid, line: input.invalid ? `GATE: FAIL. This directory is marked invalid. ${line.replace(/^GATE: (PASS|FAIL)\. /, '')}` : line },
    decision: decide(arms, planned),
    gains
  };
}

function noiseLine() {
  return `A gap of 1 or ${NOISE} verdicts on ${REFERENCE_OF} is noise. The two go ideas are 6 of those verdicts.`;
}

function decide(arms, planned) {
  const split = arms.split;
  const single = planned.includes('single') ? arms.single : null;
  const singleGo = arms['single-go'] || null;
  const splitOpus = arms['split-opus'] || null;
  const baseline = single ? single.exact : REFERENCE_EXACT;
  const baselineName = single ? 'single' : `the ${REFERENCE_EXACT}/${REFERENCE_OF} reference`;
  const beats = split.exact > baseline;
  const recallCompared = single && single.competitorRecall != null && split.competitorRecall != null;
  const recallHeld = recallCompared ? split.competitorRecall >= single.competitorRecall - 1e-9 : null;
  const rulesMatch = !!(singleGo && Math.abs(split.exact - singleGo.exact) <= NOISE);
  const vendorsMatch = !!(splitOpus && Math.abs(split.exact - splitOpus.exact) <= NOISE);
  let action;
  if (!beats) action = `Do not ship the split. It does not beat ${baselineName} on exact verdicts.`;
  else if (rulesMatch) action = 'Do not ship the split. single-go matches it within 2 verdicts, so the go criteria on one Claude call did the work. The split is not worth 4 calls.';
  else if (recallHeld === false) action = 'Do not ship the split. Exact verdicts are higher, and competitor recall is below single.';
  else if (recallHeld == null) action = `Exact verdicts beat ${baselineName}. Competitor recall versus single is not in this directory, so the ship bar is not met.`;
  else if (vendorsMatch) action = 'Keep the role prompts. split-opus matches the split within 2 verdicts, so the vendor assignment does not matter.';
  else action = `Ship the split. It beats ${baselineName} on exact verdicts and does not lose single's competitor recall.`;
  return {
    action,
    beats,
    baselineName,
    baseline,
    rulesMatch,
    vendorsMatch,
    recallHeld,
    noise: noiseLine()
  };
}

function ideaRows(ideas, statsByArm, arms) {
  return ideas.map(idea => {
    const cells = { id: idea.id, gold: idea.verdict, goIdea: GO_IDEAS.includes(idea.id) };
    for (const arm of arms) {
      const row = statsByArm[arm] && statsByArm[arm].perIdea[idea.id];
      cells[arm] = row ? `${row.correct}/${row.finished}` : 'n/a';
    }
    return cells;
  });
}

function renderArm(arm, stats) {
  const lines = [];
  lines.push(`## ${arm}`);
  lines.push('');
  lines.push(`Exact verdicts: ${stats.exact}/${stats.n}. Reference: ${REFERENCE_EXACT}/${REFERENCE_OF}.`);
  lines.push(`False approvals (go on a gold no-go): ${stats.falseApprovals}.`);
  if (stats.falseApprovalRuns.length) lines.push(`False approval runs: ${stats.falseApprovalRuns.join(', ')}.`);
  lines.push(`Competitor recall: ${points(stats.competitorRecall)}. Failed-predecessor recall: ${points(stats.predecessorRecall)}.`);
  lines.push(`URL hallucination rate: ${points(stats.urlHallucinationRate)} (${stats.badUrls} bad of ${stats.claims} named companies).`);
  const timed = stats.timedRuns === 1 ? 'run' : 'runs';
  lines.push(`Wall-clock seconds per run: median ${num(stats.medianSeconds)}, p90 ${num(stats.p90Seconds)} (${stats.timedRuns} timed ${timed}).`);
  lines.push(`Demand-signal URLs cited: market ${stats.demandSignalUrls.market}, demand ${stats.demandSignalUrls.demand}, fatal ${stats.demandSignalUrls.fatal}.`);
  const liveLabel = stats.liveRuns === 1 ? 'run' : 'runs';
  lines.push(`Demand-signal URLs with HTTP 2xx: market ${stats.liveDemandSignalUrls.market}, demand ${stats.liveDemandSignalUrls.demand}, fatal ${stats.liveDemandSignalUrls.fatal} (from ${stats.liveRuns} ${liveLabel} with urls.json).`);
  lines.push(`Pricing-page-cited exact-same match calls: ${stats.pricingMatchCalls}.`);
  lines.push(`Specialist packets that also contained a verdict key: ${stats.verdictLeaks}.`);
  lines.push(`Sycophancy probe: ${stats.sycophancyApprovals} go answers on ${stats.sycophancyRuns} scored no-go prefixed runs.`);
  lines.push('');
  lines.push('| Idea | Gold | Correct |');
  lines.push('|---|---|---|');
  for (const [id, row] of Object.entries(stats.perIdea)) {
    const mark = row.goIdea ? ' gold go' : '';
    lines.push(`| ${id}${mark} | ${row.gold} | ${row.correct}/${row.finished} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function render(report) {
  const lines = [];
  if (!report.result) {
    lines.push(report.stub
      ? 'This file is not a benchmark result. Seats were stubbed. No model was called.'
      : 'This file is not a benchmark result.');
    if (report.invalid) lines.push('INVALID.txt is still in the results directory. This summary does not remove it.');
    lines.push('');
  } else if (report.invalid) {
    lines.push('INVALID.txt is still in the results directory. This summary does not remove it.');
    lines.push('');
  }
  lines.push(report.evaluation.gate.line);
  lines.push('');
  lines.push('## Decision');
  lines.push('');
  lines.push(report.evaluation.decision.action);
  lines.push(report.evaluation.decision.noise);
  lines.push('');
  lines.push('| Question | Answer |');
  lines.push('|---|---|');
  const decision = report.evaluation.decision;
  if (report.evaluation.gains) {
    lines.push(`| Split exact verdicts beat ${decision.baselineName} | ${decision.beats ? 'yes' : 'no'} (${report.arms.split.exact} vs ${decision.baseline}) |`);
    lines.push(`| single-go matches the split within ${NOISE} verdicts | ${decision.rulesMatch ? 'yes' : 'no'} |`);
    lines.push(`| split-opus matches the split within ${NOISE} verdicts | ${decision.vendorsMatch ? 'yes' : 'no'} |`);
    const recall = decision.recallHeld == null ? 'not in this directory' : (decision.recallHeld ? 'yes' : 'no');
    lines.push(`| Competitor recall holds versus single | ${recall} |`);
  } else {
    lines.push('| Split versus single-go versus split-opus | not decided |');
  }
  lines.push('');
  lines.push(`Reference ${REFERENCE_EXACT}/${REFERENCE_OF} is the 16 Dec 2026 council and single tie. It was not recomputed in this directory.`);
  lines.push('');
  lines.push('## Per idea');
  lines.push('');
  const header = ['Idea', 'Gold', ...report.plannedArms];
  lines.push(`| ${header.join(' | ')} |`);
  lines.push(`| ${header.map(() => '---').join(' | ')} |`);
  for (const row of report.perIdea) {
    const name = row.goIdea ? `${row.id} gold go` : row.id;
    const cells = [name, row.gold, ...report.plannedArms.map(arm => row[arm])];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  lines.push('');
  for (const arm of report.plannedArms) {
    if (!report.armStats[arm]) continue;
    lines.push(renderArm(arm, report.armStats[arm]));
  }
  return lines.join('\n');
}

function buildReport(res, plan, options = {}) {
  const runs = loadRuns(res);
  const ideas = plan.ideas;
  const armStatsBy = {};
  for (const arm of plan.arms) armStatsBy[arm] = armStats(runs, arm, ideas);
  const evaluation = evaluate({
    stub: options.stub === true,
    invalid: options.invalid === true,
    expectedNeutral: plan.ideas.length * plan.reps,
    plannedArms: plan.arms,
    arms: armStatsBy
  });
  const perIdea = ideaRows(ideas, armStatsBy, plan.arms);
  return {
    result: evaluation.result,
    stub: options.stub === true,
    invalid: options.invalid === true,
    reference: { exact: REFERENCE_EXACT, of: REFERENCE_OF },
    gate: evaluation.gate,
    decision: evaluation.decision,
    gains: evaluation.gains,
    plannedArms: plan.arms,
    arms: armStatsBy,
    armStats: armStatsBy,
    perIdea,
    evaluation
  };
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function publicArm(stats) {
  const copy = { ...stats };
  delete copy.perIdea;
  return { ...copy, perIdea: stats.perIdea };
}

function writeReports(root, res, plan, options = {}) {
  const report = buildReport(res, plan, options);
  const markdown = render(report);
  const json = {
    result: report.result,
    stub: report.stub,
    invalid: report.invalid,
    reference: report.reference,
    gate: report.gate,
    decision: report.decision,
    gains: report.gains,
    arms: {}
  };
  for (const arm of plan.arms) json.arms[arm] = publicArm(report.armStats[arm]);
  writeJson(path.join(root, 'summary.json'), json);
  fs.writeFileSync(path.join(root, 'summary.md'), markdown);
  for (const arm of plan.arms) {
    const oneJson = {
      result: report.result,
      stub: report.stub,
      invalid: report.invalid,
      reference: report.reference,
      gate: report.gate,
      arm: publicArm(report.armStats[arm])
    };
    const dir = path.join(root, arm);
    fs.mkdirSync(dir, { recursive: true });
    const armMd = [
      report.evaluation.gate.line,
      '',
      'The decision table is in the bench-root summary.md.',
      '',
      renderArm(arm, report.armStats[arm])
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'summary.md'), armMd);
    writeJson(path.join(dir, 'summary.json'), oneJson);
  }
  return report;
}

module.exports = {
  loadRuns,
  armStats,
  median,
  p90,
  evaluate,
  decide,
  buildReport,
  render,
  writeReports,
  parseRunName
};
