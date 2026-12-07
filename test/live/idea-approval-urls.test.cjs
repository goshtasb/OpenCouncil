// Live check of idea-approval gold URLs. Not part of `npm test` (that suite stays offline).
// Run with `npm run test:gold`. CI runs it as its own job.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const bench = path.join(__dirname, '..', '..', 'benchmarks', 'idea-approval-2026-12');
const { fetchPage } = require(path.join(bench, 'lib', 'fetch-url.cjs'));
const ORDER = ['quibi-replay', 'moviepass-replay', 'juicero-replay', 'beepi-replay', 'rdio-replay', 'fingerstick-cancer', 'drone-coffee', 'vet-reminders', 'static-site-cli', 'sales-tax-api', 'dental-eligibility', 'startup-cards'];

test('every gold URL returns 2xx and the page contains the support phrase', { timeout: 120_000 }, async () => {
  const entries = [];
  for (const id of ORDER) {
    const g = JSON.parse(fs.readFileSync(path.join(bench, 'ideas', id, 'gold.json'), 'utf8'));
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
