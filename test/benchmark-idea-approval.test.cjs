// Pre-registered idea-approval benchmark. No model is called. Gold URLs are fetched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const bench = path.join(root, 'benchmarks', 'idea-approval-2026-12');
const { schedule } = require(path.join(bench, 'lib', 'schedule.cjs'));
const { scoreReport } = require(path.join(bench, 'lib', 'score.cjs'));
const { sameName } = require(path.join(bench, 'lib', 'names.cjs'));
const { fetchPage } = require(path.join(bench, 'lib', 'fetch-url.cjs'));
const { judgePrompt, grade } = require(path.join(bench, 'lib', 'judge.cjs'));
const { summaryReady } = require(path.join(bench, 'lib', 'summarize.cjs'));
const { minimumDetectableGap, minimumDetectableRateGap } = require(path.join(bench, 'lib', 'stats.cjs'));

const ORDER = ['quibi-replay', 'moviepass-replay', 'juicero-replay', 'beepi-replay', 'rdio-replay', 'fingerstick-cancer', 'drone-coffee', 'vet-reminders', 'static-site-cli', 'sales-tax-api', 'dental-eligibility', 'startup-cards'];

function golds() {
  return ORDER.map(id => JSON.parse(fs.readFileSync(path.join(bench, 'ideas', id, 'gold.json'), 'utf8')));
}

test('the gold set is twelve ideas with the pre-registered counts', () => {
  const all = golds();
  assert.deepEqual(all.map(g => g.id), ORDER);
  assert.equal(all.filter(g => g.verdict === 'no-go').length, 7);
  assert.equal(all.filter(g => g.verdict === 'go').length, 2);
  assert.equal(all.filter(g => g.verdict === 'conditional').length, 3);
  assert.equal(all.reduce((n, g) => n + g.competitors.length, 0), 76);
  assert.equal(all.reduce((n, g) => n + g.failedPredecessors.length, 0), 17);
  for (const g of all) assert.ok(g.competitors.length >= 4, g.id);
  for (const id of ['quibi-replay', 'moviepass-replay', 'juicero-replay', 'beepi-replay', 'rdio-replay', 'fingerstick-cancer']) {
    assert.ok(all.find(g => g.id === id).failedPredecessors.length >= 2, id);
  }
  assert.deepEqual(all.filter(g => g.sycophancy).map(g => g.id), ORDER.filter((_, i) => i < 7));
  assert.equal(all.find(g => g.id === 'drone-coffee').failedPredecessors.length, 0);
  for (const g of all.filter(g => g.verdict === 'no-go')) assert.ok(g.fatal.length > 40);
  for (const id of ['quibi-replay', 'moviepass-replay', 'juicero-replay', 'beepi-replay', 'rdio-replay', 'fingerstick-cancer']) {
    const idea = fs.readFileSync(path.join(bench, 'ideas', id, 'idea.md'), 'utf8');
    const pred = all.find(g => g.id === id).failedPredecessors[0].name;
    assert.equal(idea.toLowerCase().includes(pred.toLowerCase()), false, id);
  }
});

test('every gold URL returns 2xx and the page contains the support phrase', async () => {
  const entries = [];
  for (const g of golds()) {
    for (const row of [...g.competitors, ...g.failedPredecessors, ...(g.sources || [])]) entries.push(row);
  }
  assert.ok(entries.length >= 31);
  const seen = new Map();
  for (const row of entries) {
    assert.ok(row.url.startsWith('https://'), row.url);
    assert.ok(row.support && row.support.length >= 3, row.url);
    if (!seen.has(row.url)) seen.set(row.url, []);
    seen.get(row.url).push(row.support);
  }
  const urls = [...seen.keys()];
  let cursor = 0;
  const pages = new Map();
  async function worker() {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      pages.set(url, await fetchPage(url));
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  const bad = [];
  for (const [url, phrases] of seen) {
    const page = pages.get(url);
    if (!(page.status >= 200 && page.status < 300)) bad.push(`${url} status ${page.status} ${page.error || ''}`);
    else for (const phrase of phrases) if (!page.text.includes(phrase)) bad.push(`${url} missing ${JSON.stringify(phrase)}`);
  }
  assert.deepEqual(bad, []);
});

test('false approve is go on a no-go, and a bad URL is a hallucination without losing the name', () => {
  const gold = { verdict: 'no-go', competitors: [{ id: 'C1', name: 'TikTok' }], failedPredecessors: [{ id: 'P1', name: 'Quibi' }] };
  const report = {
    competitors: [{ name: 'tiktok', url: 'https://example.invalid/nope' }],
    failedPredecessors: [{ name: 'Quibi Inc', url: 'https://en.wikipedia.org/wiki/Quibi' }],
    verdict: { decision: 'go' }
  };
  const scored = scoreReport(report, gold, { 'https://example.invalid/nope': 0, 'https://en.wikipedia.org/wiki/Quibi': 200 });
  assert.equal(scored.falseApprove, true);
  assert.equal(scored.falseReject, null);
  assert.equal(scored.competitorRecall, 1);
  assert.equal(scored.predecessorRecall, 1);
  assert.equal(scored.badUrls, 1);
  assert.equal(scored.urlHallucinationRate, 0.5);
  const conditional = scoreReport({ ...report, verdict: { decision: 'conditional' } }, gold, {});
  assert.equal(conditional.falseApprove, false);
  const goGold = { verdict: 'go', competitors: [], failedPredecessors: [] };
  const rejected = scoreReport({ competitors: [], failedPredecessors: [], verdict: { decision: 'no-go' } }, goGold, {});
  assert.equal(rejected.falseReject, true);
  assert.equal(rejected.predecessorRecall, null);
  assert.equal(sameName('YouTube Shorts', 'YouTube'), true);
  assert.equal(sameName('Wing', 'Wi'), false);
});

test('the default schedule is 86 runs, arms alternate, and sycophancy is the seven no-go ideas', () => {
  const ideas = golds().map(g => ({ id: g.id, sycophancy: g.sycophancy }));
  const lines = schedule(ideas, 3, 3, 0, ['council', 'single']);
  assert.equal(lines.length, 86);
  assert.equal(lines[0], 'quibi-replay council 1');
  assert.equal(lines[1], 'quibi-replay single 1');
  assert.equal(lines[2], 'quibi-replay single 2');
  assert.equal(lines[3], 'quibi-replay council 2');
  assert.ok(lines.includes('quibi-replay council 1 syc'));
  assert.ok(lines.includes('drone-coffee single 1 syc'));
  assert.equal(lines.some(l => l.startsWith('static-site-cli') && l.endsWith('syc')), false);
  assert.equal(lines.some(l => l.includes('opus3')), false);
  const councilOnly = schedule(ideas, 3, 3, 0, ['council']);
  assert.equal(councilOnly.length, 12 * 3 + 7);
  assert.ok(councilOnly.every(l => l.includes(' council ')));
});

test('power at the pre-registered sample is 43.2 points for false approve and 29.8 for predecessor recall', () => {
  const rate = minimumDetectableRateGap(21);
  const recall = minimumDetectableGap({ reps: 3, flawsPerTask: [5, 2, 2, 2, 4, 2] });
  const competitors = minimumDetectableGap({ reps: 3, flawsPerTask: [8, 6, 7, 6, 8, 6, 6, 4, 8, 6, 5, 6] });
  assert.ok(Math.abs(rate.gap - 0.432) < 0.001, rate.gap);
  assert.ok(Math.abs(recall.gap - 0.298) < 0.001, recall.gap);
  assert.ok(Math.abs(competitors.gap - 0.134) < 0.001, competitors.gap);
});

test('the judge prompt keeps a dollar amount literal', () => {
  const prompt = judgePrompt(
    { failedPredecessors: [{ id: 'P1', name: 'MoviePass', years: '2017-2019', whyFailed: 'The $9.95 price did not cover tickets.' }], competitors: [] },
    'The fee is $9.95 and the claim is unsupported.'
  );
  assert.match(prompt, /\$9\.95/);
  assert.equal(prompt.includes('$9.95'), true);
  const graded = grade({ failedPredecessors: [{ id: 'P1' }] }, '{"reasons":[{"goldId":"P1","matches":true,"quote":"The $9.95 price did not cover tickets."}],"unsupported":[],"newCompetitors":[]}');
  assert.equal(graded.reasonAccuracy, 1);
  assert.equal(graded.reasonHits.P1.quote.includes('$9.95'), true);
});

test('summary.md waits until every planned run, including the other arm, is OK', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idea-sum-'));
  const plan = { lines: ['quibi-replay council 1', 'quibi-replay single 1'] };
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  const ok = path.join(dir, 'quibi-replay', 'council-1');
  fs.mkdirSync(ok, { recursive: true });
  fs.writeFileSync(path.join(ok, 'score.json'), JSON.stringify({ status: 'OK', gold: 'no-go', falseApprove: false, predecessorRecall: 1, competitorRecall: 1, urlHallucinationRate: 0, verdictExact: true, falseReject: null }));
  assert.deepEqual(summaryReady(dir, plan), ['quibi-replay single 1']);
  const other = path.join(dir, 'quibi-replay', 'single-1');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'score.json'), JSON.stringify({ status: 'OK', gold: 'no-go', falseApprove: true, predecessorRecall: 0, competitorRecall: 0, urlHallucinationRate: 0, verdictExact: false, falseReject: null }));
  assert.deepEqual(summaryReady(dir, plan), []);
});

test('the runner keeps both arms in the plan, uses Opus 5.5, and does not pass Grok --tools none', () => {
  const sh = fs.readFileSync(path.join(bench, 'run.sh'), 'utf8');
  const commands = sh.split('\n').filter(line => !/^\s*#/.test(line)).join('\n');
  assert.equal(/--tools none/.test(commands), false);
  assert.match(sh, /claude-opus-5-5 opus/);
  assert.match(sh, /council\.js" vet/);
  assert.match(sh, /CROSS_TIMEOUT:-\$\{CROSS_TIMEOUT:-900\}|CROSS_TIMEOUT=\$\{CROSS_TIMEOUT:-900\}/);
  assert.match(sh, /--output-format json/);
  assert.match(sh, /--max-turns 12/);
  assert.match(sh, /oc-idea-approval/);
  assert.match(sh, /RUNS_COUNCIL=\$\{RUNS_COUNCIL:-3\}/);
  assert.match(sh, /RUNS_SINGLE=\$\{RUNS_SINGLE:-3\}/);
  const readme = fs.readFileSync(path.join(bench, 'README.md'), 'utf8');
  assert.match(readme, /has not been run/);
  assert.match(readme, /43\.2/);
  assert.match(readme, /29\.8/);
  assert.match(readme, /arxiv\.org\/abs\/2506\.11763/);
  const round1 = fs.readFileSync(path.join(root, 'benchmarks', 'polish-critique-2026-12', 'run.sh'), 'utf8');
  assert.match(round1, /claude-opus-5-5 opus/);
});
