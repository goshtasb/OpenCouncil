'use strict';
// Preflight, one run, summarize, rescore. PREFLIGHT_ONLY does not call a model.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  REPO, IDEAS_DIR, loadDataset, buildPlan, commandLines, preflightInfo, preflightText, clisFor
} = require('./config.cjs');
const { scoreReport } = require(path.join(IDEAS_DIR, '..', 'lib', 'score.cjs'));
const { writeReports } = require('./summary.cjs');
const { runOne, defaultFetch, stubFetch } = require('./run-one.cjs');

function rootDir() {
  return process.env.BENCH_ROOT || path.join(os.homedir(), 'oc-vet-split-ab');
}

function resultsDir() {
  return path.join(rootDir(), 'results');
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function splitWords(value) {
  return String(value || '').split(/\s+/).filter(Boolean);
}

function optionsFromEnv() {
  const armsNow = splitWords(process.env.ARMS || '');
  const tasks = splitWords(process.env.TASKS || '');
  const runs = process.env.RUNS == null || process.env.RUNS === '' ? 3 : Number(process.env.RUNS);
  const sycophancy = process.env.SYCOPHANCY !== '0';
  const stub = process.env.OC_VET_SPLIT_STUB === '1';
  return { armsNow, tasks, runs, sycophancy, stub };
}

function gitCommit() {
  const result = spawnSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : 'not a git checkout';
}

function commandExists(bin) {
  const result = spawnSync('bash', ['-lc', `command -v ${bin}`], { encoding: 'utf8' });
  return result.status === 0 && String(result.stdout || '').trim().length > 0;
}

function loadPlan(file, dataset, env) {
  const existing = fs.existsSync(file) ? readJson(file) : null;
  return buildPlan(dataset, {
    armsNow: env.armsNow.length ? env.armsNow : undefined,
    tasks: env.tasks.length ? env.tasks : undefined,
    reps: env.runs,
    sycophancy: env.sycophancy,
    existing
  });
}

function prepare() {
  const env = optionsFromEnv();
  const res = resultsDir();
  const root = rootDir();
  fs.mkdirSync(res, { recursive: true });
  const dataset = loadDataset();
  const plan = loadPlan(path.join(res, 'plan.json'), dataset, env);
  const armsNow = env.armsNow.length ? env.armsNow : plan.arms;
  for (const arm of armsNow) {
    if (!plan.arms.includes(arm)) throw new Error(`${arm} is not in this plan.`);
  }
  const info = preflightInfo(plan, armsNow);
  const text = preflightText(info);
  fs.writeFileSync(path.join(res, 'commit.txt'), `${gitCommit()}\n`);
  fs.writeFileSync(path.join(res, 'preflight.txt'), text);
  writeJson(path.join(res, 'preflight.json'), info);
  process.stdout.write(text);
  if (process.env.PREFLIGHT_ONLY === '1') return;
  if (fs.existsSync(path.join(res, 'INVALID.txt'))) {
    throw new Error(`This results directory was marked invalid. Use a fresh BENCH_ROOT.\n${fs.readFileSync(path.join(res, 'INVALID.txt'), 'utf8')}`);
  }
  const stubMark = path.join(res, 'stub.txt');
  if (fs.existsSync(stubMark) && !env.stub) {
    throw new Error('This directory was a stub run. Use a fresh BENCH_ROOT.');
  }
  if (!fs.existsSync(stubMark) && env.stub && fs.existsSync(path.join(res, 'plan.json'))) {
    throw new Error('This directory is a real plan. Do not point stub seats at it.');
  }
  if (!env.stub) {
    const schema = path.join(REPO, 'dist', 'vet', 'schema.js');
    if (!fs.existsSync(schema)) throw new Error('This checkout is not built. Run: npm ci && npm run build');
    const missing = clisFor(armsNow).filter(bin => !commandExists(bin));
    if (missing.length) {
      throw new Error(`Missing CLI on PATH: ${missing.join(', ')}. This command did not call a model.`);
    }
  } else {
    fs.writeFileSync(stubMark, 'stub seats\n');
  }
  if (!fs.existsSync(path.join(res, 'plan.json'))) writeJson(path.join(res, 'plan.json'), plan);
  const lines = commandLines(plan, armsNow);
  fs.writeFileSync(path.join(res, 'schedule.txt'), lines.join('\n') + (lines.length ? '\n' : ''));
  console.log(`Schedule: ${lines.length} runs. Results: ${res}`);
}

async function one() {
  const env = optionsFromEnv();
  const res = resultsDir();
  const dataset = loadDataset();
  const plan = readJson(path.join(res, 'plan.json'));
  const idea = process.argv[3];
  const arm = process.argv[4];
  const n = process.argv[5];
  const syc = process.argv[6] || '';
  if (!idea || !arm || !n) throw new Error('usage: run.cjs one IDEA ARM N [syc]');
  if (!plan.arms.includes(arm)) throw new Error(`${arm} is not in this plan.`);
  const runner = env.stub ? require('./stub-seat.cjs').runSeat : require('./seat-cli.cjs').runSeat;
  const fetchPage = env.stub ? stubFetch() : defaultFetch();
  const result = await runOne({
    res,
    dataset,
    idea,
    arm,
    n,
    syc,
    runner,
    fetchPage,
    stub: env.stub,
    timeoutSeconds: Number(process.env.MODEL_TIMEOUT || 900)
  });
  if (result && result.ok === false) {
    // A recorded ERROR is resumable. The process itself succeeded.
    return;
  }
}

function flags(res) {
  return {
    stub: fs.existsSync(path.join(res, 'stub.txt')),
    invalid: fs.existsSync(path.join(res, 'INVALID.txt'))
  };
}

function summarize() {
  const res = resultsDir();
  const planFile = path.join(res, 'plan.json');
  if (!fs.existsSync(planFile)) throw new Error('No plan.json. Run the benchmark before summarizing.');
  const plan = readJson(planFile);
  const { stub, invalid } = flags(res);
  const missing = (plan.lines || []).filter(line => {
    const [idea, arm, n, syc] = line.split(/\s+/);
    const dir = path.join(res, idea, `${arm}-${n}${syc === 'syc' ? '-syc' : ''}`);
    const score = fs.existsSync(path.join(dir, 'score.json')) ? readJson(path.join(dir, 'score.json')) : null;
    return !score || score.status !== 'OK';
  });
  if (missing.length && !invalid) {
    console.log(`summary.md was not written. ${missing.length} planned runs are not OK. The same command resumes.`);
    process.exitCode = 2;
    return;
  }
  const report = writeReports(rootDir(), res, plan, { stub, invalid });
  console.log(`Summary: ${path.join(rootDir(), 'summary.md')}`);
  if (stub) console.log('Stub run. Not a result.');
  if (!report.result) process.exitCode = invalid ? 1 : 0;
}

function resolveResults(target) {
  if (!target) throw new Error('Usage: rescore.sh RESULTS_DIR');
  if (!fs.existsSync(target)) throw new Error(`No such directory: ${target}`);
  if (fs.existsSync(path.join(target, 'results', 'plan.json')) || fs.existsSync(path.join(target, 'results', 'schedule.txt'))) {
    return { root: target, res: path.join(target, 'results') };
  }
  return { root: path.dirname(target), res: target };
}

function rescore() {
  const target = process.argv[3];
  const { root, res } = resolveResults(target);
  loadDataset();
  let saw = 0;
  let wrote = 0;
  let failed = 0;
  for (const idea of fs.readdirSync(res)) {
    const ideaDir = path.join(res, idea);
    if (!fs.statSync(ideaDir).isDirectory()) continue;
    const goldFile = path.join(IDEAS_DIR, idea, 'gold.json');
    for (const name of fs.readdirSync(ideaDir)) {
      const runDir = path.join(ideaDir, name);
      if (!fs.statSync(runDir).isDirectory()) continue;
      const reportFile = path.join(runDir, 'report.json');
      const urlFile = path.join(runDir, 'urls.json');
      if (!fs.existsSync(reportFile) || !fs.statSync(reportFile).size || !fs.existsSync(urlFile)) continue;
      saw += 1;
      if (!fs.existsSync(goldFile)) {
        console.error(`No gold file for ${idea}/${name}`);
        failed += 1;
        continue;
      }
      try {
        const report = readJson(reportFile);
        const gold = readJson(goldFile);
        const urls = readJson(urlFile);
        writeJson(path.join(runDir, 'score.json'), scoreReport(report, gold, urls));
        wrote += 1;
        console.log(`scored ${idea}/${name}`);
      } catch (err) {
        console.error(`Could not score ${idea}/${name}: ${err && err.message ? err.message : err}`);
        failed += 1;
      }
    }
  }
  if (!saw) {
    console.error(`No run with report.json and urls.json under ${res}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Rewrote ${wrote} score.json file(s) from report.json, gold.json, and urls.json.`);
  const planFile = path.join(res, 'plan.json');
  if (fs.existsSync(planFile)) {
    const plan = readJson(planFile);
    const { stub, invalid } = flags(res);
    writeReports(root, res, plan, { stub, invalid });
    console.log(`Summary: ${path.join(root, 'summary.md')}`);
  } else {
    console.log('No plan.json, so summary.md was not written.');
  }
  if (fs.existsSync(path.join(res, 'INVALID.txt'))) {
    console.log('INVALID.txt is still there. This command does not remove it.');
  }
  if (failed) process.exitCode = 1;
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'prepare') return prepare();
  if (cmd === 'one') return one();
  if (cmd === 'summarize') return summarize();
  if (cmd === 'rescore') return rescore();
  throw new Error('usage: run.cjs prepare|one|summarize|rescore');
}

if (require.main === module) {
  main().catch(err => {
    console.error(String(err && err.message ? err.message : err));
    process.exit(1);
  });
}

module.exports = { prepare, optionsFromEnv, rootDir, resultsDir };
