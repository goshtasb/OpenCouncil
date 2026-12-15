'use strict';
// One-key idea-approval runner. It does not claim parity with the three-CLI council.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const bench = path.join(__dirname, '..');
const repo = path.join(bench, '..', '..');
const { scoreReport } = require('./score.cjs');
const { fetchPage } = require('./fetch-url.cjs');

function ideaIds() {
  return fs.readdirSync(path.join(bench, 'ideas'))
    .filter(name => fs.existsSync(path.join(bench, 'ideas', name, 'idea.md')))
    .sort();
}

function planText(env) {
  const ids = env.PILOT === '1' ? ideaIds().slice(0, 1) : ideaIds();
  const runs = Math.max(1, Number(env.RUNS || 1) || 1);
  const lines = [
    'One-key OpenRouter run of the idea-approval ideas.',
    'This is not a parity result. It does not compare one-key mode to the three-CLI council.',
    'No score is published from this plan.',
    `Command: node bin/council.js vet --via openrouter --file <idea> --timeout 900`,
    `Ideas: ${ids.join(', ')}`,
    `Runs per idea: ${runs}`
  ];
  return lines.join('\n');
}

async function grade(id, out, fetchImpl) {
  const vetPath = path.join(out, 'vet.json');
  if (!fs.existsSync(vetPath)) return `${id}: no vet.json, so it was not scored`;
  const vet = JSON.parse(fs.readFileSync(vetPath, 'utf8'));
  if (!vet.report) return `${id}: no report, so it was not scored`;
  const gold = JSON.parse(fs.readFileSync(path.join(bench, 'ideas', id, 'gold.json'), 'utf8'));
  const claims = [...(vet.report.competitors || []), ...(vet.report.failedPredecessors || [])];
  const status = {};
  for (const claim of claims) {
    if (!claim.url || status[claim.url] !== undefined) continue;
    const page = await fetchImpl(claim.url);
    status[claim.url] = page.status;
  }
  const scored = scoreReport(vet.report, gold, status);
  fs.writeFileSync(path.join(out, 'score.json'), `${JSON.stringify(scored, null, 2)}\n`);
  return `${id}: scored decision ${scored.decision || 'missing'} against gold ${scored.gold}. This number is not a parity result.`;
}

function runVet(ideaFile, outDir, env, spawnImpl) {
  return new Promise(resolve => {
    const child = spawnImpl(process.execPath, [
      path.join(repo, 'bin', 'council.js'), 'vet', '--via', 'openrouter', '--file', ideaFile, '-o', outDir, '--timeout', '900'
    ], { env: { ...process.env, ...env } });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', code => resolve({ code: code || 0, stderr }));
  });
}

async function main(env = process.env, deps = {}) {
  const text = planText(env);
  if (env.DRY_RUN === '1') return { code: 0, text };
  if (!env.OPENROUTER_API_KEY) {
    return { code: 1, text: `${text}\nOPENROUTER_API_KEY is not set. No model was called.` };
  }
  const root = env.BENCH_ROOT || path.join(require('os').tmpdir(), 'oc-idea-approval-openrouter');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'plan.txt'), `${text}\n`);
  const spawnImpl = deps.spawn || spawn;
  const ids = env.PILOT === '1' ? ideaIds().slice(0, 1) : ideaIds();
  const runs = Math.max(1, Number(env.RUNS || 1) || 1);
  const notes = [text];
  for (const id of ids) {
    for (let n = 1; n <= runs; n++) {
      const out = path.join(root, id, `openrouter-${n}`);
      fs.mkdirSync(out, { recursive: true });
      const result = await runVet(path.join(bench, 'ideas', id, 'idea.md'), out, env, spawnImpl);
      notes.push(`${id} run ${n}: exit ${result.code}`);
      if (result.code !== 0) notes.push(result.stderr.split('\n').slice(-5).join('\n'));
      else notes.push(await grade(id, out, deps.fetchPage || fetchPage));
    }
  }
  const summary = [
    '# One-key OpenRouter run',
    '',
    'This is not a parity result. It does not compare one-key mode to the three-CLI council.',
    'Do not publish these notes as a benchmark score.',
    '',
    ...notes,
    ''
  ].join('\n');
  fs.writeFileSync(path.join(root, 'summary.md'), summary);
  return { code: 0, text: summary, root };
}

if (require.main === module) {
  main().then(result => {
    process.stdout.write(`${result.text}\n`);
    process.exit(result.code);
  }).catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { main, planText };
