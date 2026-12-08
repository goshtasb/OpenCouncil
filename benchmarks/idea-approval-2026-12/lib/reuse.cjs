'use strict';
// Reuse a previous idea-approval arm, pick the pilot idea, and decide when a cross-judge
// has to be run again. The scorer and the gold files are not touched.
const fs = require('fs');
const path = require('path');
const { paymentOrAuth } = require('./validity.cjs');
const { HISTORICAL_SINGLE_MODEL } = require('./models.cjs');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** First gold no-go idea in `order` that names at least one failed predecessor. */
function pilotIdea(ideasDir, order) {
  for (const id of order) {
    const gold = readJson(path.join(ideasDir, id, 'gold.json'));
    if (!gold || gold.verdict !== 'no-go') continue;
    if (Array.isArray(gold.failedPredecessors) && gold.failedPredecessors.length > 0) return id;
  }
  return '';
}

function runDir(res, line) {
  const [idea, arm, n, syc] = line.split(/\s+/);
  return { idea, arm, n, syc: syc === 'syc', rel: path.join(idea, `${arm}-${n}${syc === 'syc' ? '-syc' : ''}`) };
}

function nonEmpty(file) {
  try { return fs.statSync(file).size > 0; } catch { return false; }
}

/**
 * Copy runs whose arm is not in `runningArms` from a previous results dir.
 * A run is reusable only when report.json exists and is not empty.
 * Writes reuse.json in the destination. Throws when a planned run cannot be copied.
 */
function recordedArmModel(dir) {
  try {
    const text = fs.readFileSync(path.join(dir, 'model.txt'), 'utf8').trim();
    if (text) return text;
  } catch { /* the Dec 7 single arm did not write model.txt */ }
  return HISTORICAL_SINGLE_MODEL;
}

function copyReused(from, to, runningArms, harnessCommit, singleModel) {
  const plan = readJson(path.join(to, 'plan.json'));
  if (!plan || !Array.isArray(plan.lines)) throw new Error('plan.json has no lines yet');
  const running = new Set(String(runningArms || '').split(/\s+/).filter(Boolean));
  const sourceCommitFile = path.join(from, 'commit.txt');
  const sourceCommit = fs.existsSync(sourceCommitFile) ? fs.readFileSync(sourceCommitFile, 'utf8').trim() : 'not recorded';
  const runs = [];
  const missing = [];
  const blocked = [];
  for (const line of plan.lines) {
    const run = runDir(to, line);
    if (running.has(run.arm)) continue;
    const source = path.join(from, run.rel);
    const report = path.join(source, 'report.json');
    if ((run.arm === 'single' || run.arm === 'opus3') && singleModel) {
      const used = recordedArmModel(source);
      if (used !== singleModel) {
        blocked.push(`${run.rel} used ${used}, this launch resolved ${singleModel}`);
        continue;
      }
    }
    if (!nonEmpty(report)) { missing.push(run.rel); continue; }
    const dest = path.join(to, run.rel);
    fs.cpSync(source, dest, { recursive: true });
    if (!nonEmpty(path.join(dest, 'report.json'))) { missing.push(run.rel); continue; }
    runs.push({
      idea: run.idea,
      arm: run.arm,
      run: path.basename(run.rel),
      source,
      bytes: fs.statSync(report).size,
      commit: sourceCommit
    });
  }
  if (blocked.length) {
    throw new Error(`The reused single arm does not match this launch, so it was not copied. Re-run with ARMS including single. ${blocked.join('; ')}`);
  }
  if (missing.length) {
    throw new Error(`No reusable non-empty report.json for: ${missing.join(', ')}`);
  }
  const data = { from, sourceCommit, harnessCommit: harnessCommit || 'unknown', runs };
  fs.writeFileSync(path.join(to, 'reuse.json'), JSON.stringify(data, null, 2) + '\n');
  return data;
}

/** Model id written on a judgment, whatever its status. Missing file or missing id is an empty string. */
function recordedJudgeModel(file) {
  const data = readJson(file);
  if (!data || typeof data.model !== 'string' || !data.model) return '';
  return data.model;
}

/**
 * A recorded served id agrees when it is missing, equal to the requested id, or — for the
 * Grok cross judge only — exactly that id plus `-build`. Any other served id is a different model.
 */
function servedAgrees(data, allowBuild) {
  if (!data || typeof data.served !== 'string' || !data.served) return true;
  const model = typeof data.model === 'string' ? data.model : '';
  if (!model) return false;
  if (data.served.toLowerCase() === model.toLowerCase()) return true;
  return Boolean(allowBuild) && data.served.toLowerCase() === `${model}-build`.toLowerCase();
}

/**
 * A reused report has to be judged again when its primary judge, or its cross judge,
 * is missing or is not the id this harness will use. `crossModel` empty means this
 * launch is not running a cross judge. The arm's report is not considered.
 */
function judgeMismatch(dir, primaryModel, crossModel) {
  if (!nonEmpty(path.join(dir, 'report.json'))) return { primary: false, cross: false };
  const primaryFile = readJson(path.join(dir, 'judge.json'));
  const crossFile = readJson(path.join(dir, 'cross.json'));
  const primary = recordedJudgeModel(path.join(dir, 'judge.json')) !== String(primaryModel || '') || !servedAgrees(primaryFile, false);
  const cross = Boolean(crossModel) && (recordedJudgeModel(path.join(dir, 'cross.json')) !== String(crossModel) || !servedAgrees(crossFile, true));
  return { primary, cross };
}

/** Reused runs in reuse.json whose judge ids are missing or different. */
function runsToRejudge(res, primaryModel, crossModel) {
  const data = readJson(path.join(res, 'reuse.json'));
  if (!data || !Array.isArray(data.runs)) return [];
  const out = [];
  for (const run of data.runs) {
    const dir = path.join(res, run.idea, run.run);
    const mismatch = judgeMismatch(dir, primaryModel, crossModel);
    if (!mismatch.primary && !mismatch.cross) continue;
    const syc = String(run.run || '').endsWith('-syc');
    const base = syc ? String(run.run).slice(0, -4) : String(run.run || '');
    const n = (base.match(/-(\d+)$/) || [])[1] || '';
    out.push({ idea: run.idea, arm: run.arm, n, syc: syc ? 'syc' : '', dir, primary: mismatch.primary, cross: mismatch.cross });
  }
  return out;
}

/** True when this run has a report and its cross-judge is missing, empty, 402, or an auth error. */
function crossFailed(dir) {
  if (!nonEmpty(path.join(dir, 'report.json'))) return false;
  const cross = readJson(path.join(dir, 'cross.json'));
  if (cross && cross.status === 'OK' && nonEmpty(path.join(dir, 'cross.txt'))) return false;
  const files = ['cross.err', 'cross.raw', 'cross.txt', 'cross.json'].map(name => {
    try { return fs.readFileSync(path.join(dir, name), 'utf8'); } catch { return ''; }
  }).join('\n');
  if (paymentOrAuth(files)) return true;
  return true;
}

function reuseSection(res) {
  const data = readJson(path.join(res, 'reuse.json'));
  if (!data || !Array.isArray(data.runs) || !data.runs.length) return '';
  const arms = [...new Set(data.runs.map(run => run.arm))];
  const lines = ['## Reused runs', ''];
  lines.push(`Reused ${arms.join(', ')} from \`${data.from}\` (source commit: ${data.sourceCommit}). This summary was written by harness commit \`${data.harnessCommit}\`.`, '');
  for (const run of data.runs) lines.push(`- ${run.idea}/${run.run} from \`${run.source}\``);
  lines.push('');
  return lines.join('\n');
}

function seatCheckSection(res) {
  const file = path.join(res, 'vet-preflight.txt');
  if (!fs.existsSync(file)) return '';
  const lines = fs.readFileSync(file, 'utf8').split(/\n/);
  const start = lines.findIndex(line => /^\| Seat \|/.test(line));
  if (start < 0) return '';
  const table = [];
  for (let i = start; i < lines.length; i++) {
    if (table.length && !lines[i].startsWith('|')) break;
    if (lines[i].startsWith('|')) table.push(lines[i]);
  }
  if (!table.length) return '';
  return ['## Seat check', '', ...table, ''].join('\n');
}

function pilotReport(res, idea) {
  const root = path.join(res, idea);
  if (!fs.existsSync(root)) {
    process.stderr.write(`Pilot saved no run for ${idea}.\n`);
    return 1;
  }
  const runs = fs.readdirSync(root).filter(name => name.startsWith('council-')).sort();
  if (!runs.length) {
    process.stderr.write(`Pilot saved no council run for ${idea}.\n`);
    return 1;
  }
  const dir = path.join(root, runs[0]);
  const vet = readJson(path.join(dir, 'vet.json'));
  const md = (() => { try { return fs.readFileSync(path.join(dir, 'vet.md'), 'utf8'); } catch { return ''; } })();
  const table = md.split('\n').filter(line => line.startsWith('|'));
  process.stdout.write(`Pilot ${idea} ${runs[0]}\n`);
  if (table.length) process.stdout.write(table.join('\n') + '\n');
  const gaps = vet && Array.isArray(vet.gaps) ? vet.gaps : [];
  process.stdout.write(gaps.length ? `Gaps:\n${gaps.map(gap => `- ${gap}`).join('\n')}\n` : 'Gaps: none\n');
  const researchers = vet && Array.isArray(vet.researchers) ? vet.researchers : [];
  const answered = researchers.filter(r => r && r.report).length;
  process.stdout.write(`Seats with a report: ${answered} of ${researchers.length || 3}\n`);
  for (const r of researchers) {
    const who = (r && (r.name || (r.seat && r.seat.provider))) || 'seat';
    process.stdout.write(`- ${who}: ${r && r.report ? 'report' : (r && r.error) || 'no usable report'}\n`);
  }
  return answered >= 3 && !(vet && vet.allowMissingSeats) ? 0 : 1;
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'pilot') {
    const idea = pilotIdea(args[0], String(args[1] || '').split(/\s+/).filter(Boolean));
    if (!idea) { process.stderr.write('No gold no-go idea with a predecessor list.\n'); process.exit(1); }
    process.stdout.write(idea);
    return;
  }
  if (cmd === 'copy') {
    try {
      const data = copyReused(args[0], args[1], args[3], args[2], args[4] || '');
      process.stdout.write(`Reused ${data.runs.length} run(s) from ${data.from} (source commit: ${data.sourceCommit}).\n`);
    } catch (err) {
      process.stderr.write(String(err && err.message ? err.message : err) + '\n');
      process.exit(1);
    }
    return;
  }
  if (cmd === 'cross-failed') {
    process.exit(crossFailed(args[0]) ? 0 : 1);
  }
  if (cmd === 'mismatch') {
    const cross = args[2] === '-' ? '' : (args[2] || '');
    const mismatch = judgeMismatch(args[0], args[1], cross);
    process.exit(mismatch.primary || mismatch.cross ? 0 : 1);
  }
  if (cmd === 'list-rejudge') {
    const cross = args[2] === '-' ? '' : (args[2] || '');
    for (const row of runsToRejudge(args[0], args[1], cross)) {
      process.stdout.write(`${row.idea} ${row.arm} ${row.n} ${row.syc}\n`);
    }
    return;
  }
  if (cmd === 'pilot-report') {
    process.exit(pilotReport(args[0], args[1]));
  }
  process.stderr.write('Usage: node reuse.cjs pilot|copy|cross-failed|mismatch|list-rejudge|pilot-report\n');
  process.exit(1);
}

module.exports = { pilotIdea, copyReused, crossFailed, judgeMismatch, runsToRejudge, reuseSection, seatCheckSection, pilotReport, servedAgrees, recordedArmModel };
if (require.main === module) main();
