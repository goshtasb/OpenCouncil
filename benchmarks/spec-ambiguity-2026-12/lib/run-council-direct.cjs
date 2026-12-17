'use strict';
// Setup (d) only. Reads finished (a), (b), and (c) scores. Does not call those setups.
const fs = require('fs');
const path = require('path');
const { loadDataset } = require('./dataset.cjs');
const { preflight } = require('./preflight.cjs');
const { SEATS } = require('./pins.cjs');
const {
  planCalls,
  planText,
  recordedDurations,
  runIssue,
  writeCouncilDirectSummary
} = require('./council-direct.cjs');

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function resultsRoot() {
  return path.join(process.env.BENCH_ROOT || path.join(process.env.HOME || '', 'oc-spec-ambiguity'), 'results');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const preflightOnly = args.has('--preflight') || process.env.PREFLIGHT_ONLY === '1';
  const root = resultsRoot();
  fs.mkdirSync(root, { recursive: true });
  const dataset = loadDataset();
  if (!dataset.all.length) throw new Error(`no issues in ${dataset.file}`);
  const issues = dryRun || preflightOnly ? dataset.all : dataset.issues;
  const durations = recordedDurations(root);
  const plan = planCalls(issues, root, { probes: true });
  console.log(planText(plan, durations));
  if (dryRun) return;
  const report = await preflight({ timeoutSeconds: Number(process.env.PREFLIGHT_TIMEOUT || 90) });
  writeJson(path.join(root, 'council-direct-preflight.json'), {
    at: new Date().toISOString(),
    ok: report.ok,
    seats: SEATS,
    rows: report.rows,
    plan
  });
  console.log(report.table);
  if (!report.ok) {
    console.error(`STOP: a pinned model is not available. ${report.error}`);
    console.error('Nothing was substituted. Fix the CLI sign-in or the model id, then run the same command.');
    process.exit(1);
  }
  if (preflightOnly) {
    console.log('Preflight confirmed opus, gemini-4-neon-high, and grok-4.7. No issue was sent.');
    return;
  }
  for (const issue of dataset.issues) {
    if (!Array.isArray(issue.gold_questions) || !issue.gold_questions.length) {
      throw new Error(`${issue.id} has no gold questions`);
    }
    console.log(`-- ${issue.id} ${issue.repo}#${issue.issue_number} council-direct`);
    await runIssue(issue, root);
  }
  const written = writeCouncilDirectSummary({ resultsDir: root, issues: dataset.all });
  process.stdout.write(written.summary);
}

main().catch(err => {
  console.error(String(err && err.stack || err));
  process.exit(1);
});
