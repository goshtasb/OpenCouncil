'use strict';
const fs = require('fs');
const path = require('path');
const { SETUPS } = require('./pins.cjs');
const { loadDataset } = require('./dataset.cjs');
const { summarizeSetups, gate, resultsTable, pct } = require('./score.cjs');

const SPOT_SEED = 20261216;
const SPOT_N = 20;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function writeJson(file, value) {
  writeText(file, JSON.stringify(value, null, 2) + '\n');
}

function collect(resultsDir, issues) {
  const perIssue = [];
  const missing = [];
  for (const issue of issues) {
    const setups = {};
    let ok = true;
    for (const setup of SETUPS) {
      const file = path.join(resultsDir, issue.id, setup, 'score.json');
      if (!fs.existsSync(file)) { ok = false; continue; }
      const score = readJson(file);
      if (score.status !== 'OK') { ok = false; continue; }
      setups[setup] = score;
    }
    if (ok && SETUPS.every(setup => setups[setup])) perIssue.push({ id: issue.id, url: issue.url, setups });
    else missing.push(issue.id);
  }
  return { perIssue, missing };
}

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function decisionsFrom(perIssue) {
  const rows = [];
  for (const issue of perIssue) {
    for (const setup of SETUPS) {
      const score = issue.setups[setup];
      for (const gold of score.gold_detail || []) {
        rows.push({
          key: `${issue.id}/${setup}/gold/${gold.id}`,
          issue: issue.id,
          setup,
          kind: 'gold',
          id: gold.id,
          text: gold.question,
          judge: gold.matched ? 'matched' : 'unmatched',
          evidence: gold.evidence || ''
        });
      }
      for (const gen of score.generated_detail || []) {
        rows.push({
          key: `${issue.id}/${setup}/generated/${gen.id}`,
          issue: issue.id,
          setup,
          kind: 'generated',
          id: gen.id,
          text: gen.question,
          judge: gen.irrelevant ? 'irrelevant' : 'relevant',
          evidence: gen.reason || ''
        });
      }
    }
  }
  return rows;
}

function sampleDecisions(rows) {
  const copy = rows.slice().sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const rand = lcg(SPOT_SEED);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy.slice(0, Math.min(SPOT_N, copy.length));
}

function spotSheet(rows) {
  const lines = [
    '# Hand spot-check',
    '',
    'Judge decisions sampled with seed 20261216. Fill `spotcheck/human.json` before citing the gate.',
    'For each key, `agree` is true when your label matches the judge column.',
    '',
    '```json',
    '{ "items": [ { "key": "' + (rows[0] ? rows[0].key : '01/council/gold/G1') + '", "agree": true } ] }',
    '```',
    '',
    '| Key | Kind | Judge | Text | Evidence |',
    '| --- | --- | --- | --- | --- |'
  ];
  for (const row of rows) {
    const cell = text => String(text || '').replace(/\|/g, '/').replace(/\n/g, ' ');
    lines.push(`| ${row.key} | ${row.kind} | ${row.judge} | ${cell(row.text)} | ${cell(row.evidence)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function agreement(sheet, human) {
  if (!human || !Array.isArray(human.items)) return { filled: 0, n: sheet.length, rate: null };
  const byKey = new Map(human.items.filter(item => typeof item.agree === 'boolean').map(item => [item.key, item.agree]));
  let filled = 0;
  let agree = 0;
  for (const row of sheet) {
    if (!byKey.has(row.key)) continue;
    filled++;
    if (byKey.get(row.key)) agree++;
  }
  return { filled, n: sheet.length, agree, rate: filled ? agree / filled : null };
}

function sumCost(resultsDir) {
  let cost = 0;
  let calls = 0;
  let duration = 0;
  let reported = 0;
  if (!fs.existsSync(resultsDir)) return { cost, calls, duration, reported };
  const stack = [resultsDir];
  while (stack.length) {
    const dir = stack.pop();
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) stack.push(full);
      else if (name === 'meta.json') {
        const meta = readJson(full);
        calls++;
        duration += Number(meta.duration_ms) || 0;
        if (meta.usage && typeof meta.usage.total_cost_usd === 'number') {
          cost += meta.usage.total_cost_usd;
          reported++;
        }
      }
    }
  }
  return { cost, calls, duration, reported };
}

function writeSummary({ resultsDir, datasetFile, benchDir }) {
  const dataset = loadDataset(datasetFile);
  const { perIssue, missing } = collect(resultsDir, dataset.all);
  const complete = missing.length === 0 && perIssue.length === dataset.all.length && dataset.all.length > 0;
  const benchRoot = path.dirname(resultsDir);
  const lines = [
    '# Spec ambiguity results',
    '',
    complete
      ? 'Every issue has a score for all three setups. The gate below is the judge grade.'
      : `Incomplete: ${perIssue.length} of ${dataset.all.length} issues have all three scores. Missing: ${missing.join(', ') || 'none'}. No gate is reported until the set is complete.`,
    ''
  ];
  let decision = null;
  if (complete) {
    const by = summarizeSetups(perIssue);
    decision = gate(by);
    lines.push(resultsTable(by, decision));
    lines.push('');
    lines.push('Recall and noise are macro-averages: each issue counts once. The margin was fixed at 10 percentage points before this run.');
    lines.push('');
    lines.push('Counts (micro, all issues pooled):');
    lines.push('');
    lines.push('| Setup | Gold matched | Gold | Irrelevant | Generated |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const setup of SETUPS) {
      const row = by[setup];
      const label = setup === 'council' ? '(a) council' : setup === 'self_consistency' ? '(b) one model × 3' : '(c) one model, list ambiguities';
      lines.push(`| ${label} | ${row.matched} | ${row.gold} | ${row.irrelevant} | ${row.generated} |`);
    }
    lines.push('');
  }
  const sheetRows = sampleDecisions(decisionsFrom(perIssue));
  const humanFile = path.join(benchRoot, 'spotcheck', 'human.json');
  const human = fs.existsSync(humanFile) ? readJson(humanFile) : null;
  const audit = agreement(sheetRows, human);
  writeText(path.join(benchRoot, 'spotcheck', 'sheet.md'), sheetRows.length ? spotSheet(sheetRows) : '# Hand spot-check\n\nNo scored decisions yet.\n');
  writeJson(path.join(benchRoot, 'spotcheck', 'sample.json'), { seed: SPOT_SEED, n: sheetRows.length, rows: sheetRows });
  lines.push('## Hand audit');
  lines.push('');
  if (!sheetRows.length) lines.push('No judge decisions to sample yet.');
  else if (audit.rate === null) lines.push(`Pending. ${sheetRows.length} decisions are in spotcheck/sheet.md. The gate is a machine grade until that sheet is filled.`);
  else lines.push(`${audit.agree} of ${audit.filled} filled decisions agree with the judge (${pct(audit.rate)}). ${audit.filled} of ${audit.n} sampled decisions are filled.`);
  lines.push('');
  const cost = sumCost(resultsDir);
  lines.push('## Recorded usage');
  lines.push('');
  lines.push(`- Calls with a meta file: ${cost.calls}`);
  lines.push(`- Sum of recorded call durations: ${(cost.duration / 1000).toFixed(1)}s`);
  lines.push(cost.reported
    ? `- Sum of total_cost_usd reported by a CLI: $${cost.cost.toFixed(4)} (${cost.reported} calls reported a figure)`
    : '- No CLI reported total_cost_usd.');
  lines.push('');
  lines.push('This file is generated by lib/summarize.cjs. Do not edit scores by hand.');
  lines.push('');
  const summary = lines.join('\n');
  writeText(path.join(benchRoot, 'summary.md'), summary);
  if (complete) writeJson(path.join(resultsDir, 'gate.json'), decision);
  return { summary, complete, decision };
}

function main() {
  const resultsDir = process.argv[2] || path.join(process.env.BENCH_ROOT || path.join(process.env.HOME || '', 'oc-spec-ambiguity'), 'results');
  const datasetFile = process.argv[3] || process.env.DATASET_FILE;
  const written = writeSummary({ resultsDir, datasetFile, benchDir: path.join(__dirname, '..') });
  process.stdout.write(written.summary);
}

module.exports = { writeSummary, sampleDecisions, decisionsFrom, agreement, SPOT_SEED };
if (require.main === module) main();
