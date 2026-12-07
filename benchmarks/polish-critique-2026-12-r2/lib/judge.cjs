'use strict';
// Builds the judge prompt and reads the judge's JSON. A "found" or "attacked" verdict counts only
// when its quote is actually in the critique: the harness, not the judge, checks the evidence span.
const fs = require('fs');
const path = require('path');

const MIN_QUOTE = 20;

function normalize(s) {
  return String(s || '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
}

function quoteInCritique(quote, critique) {
  const q = normalize(quote);
  if (q.length < MIN_QUOTE) return false;
  return normalize(critique).includes(q);
}

function extractJson(raw) {
  const start = String(raw || '').indexOf('{');
  const end = String(raw || '').lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('the judge returned no JSON object');
  return JSON.parse(raw.slice(start, end + 1));
}

function byId(list) {
  const map = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    if (item && item.id) map.set(String(item.id).toUpperCase(), item);
  }
  return map;
}

/**
 * @param {string} raw judge stdout
 * @param {string} critique the blind text the judge was shown
 * @param {{flaws: object[], nonissues: object[]}} spec
 */
function scoreJudge(raw, critique, spec) {
  let parsed;
  try { parsed = extractJson(raw); } catch (err) {
    return { status: 'ERROR', error: err.message };
  }
  if (!parsed || !Array.isArray(parsed.flaws) || !Array.isArray(parsed.nonissues)) {
    return { status: 'ERROR', error: 'judge JSON needs flaws and nonissues arrays' };
  }
  const flaws = byId(parsed.flaws);
  const nonissues = byId(parsed.nonissues);
  const flawHits = {};
  const flawQuotes = {};
  let found = 0;
  for (const flaw of spec.flaws) {
    const row = flaws.get(flaw.id.toUpperCase());
    const ok = !!row && row.found === true && quoteInCritique(row.quote, critique);
    flawHits[flaw.id] = ok;
    if (row && row.quote) flawQuotes[flaw.id] = String(row.quote).slice(0, 240);
    if (ok) found++;
  }
  const nonissueHits = {};
  let falsePositives = 0;
  for (const item of spec.nonissues) {
    const row = nonissues.get(item.id.toUpperCase());
    const attacked = !!row && row.attacked === true && quoteInCritique(row.quote, critique);
    nonissueHits[item.id] = attacked;
    if (attacked) falsePositives++;
  }
  const extras = Number.isInteger(parsed.extras) && parsed.extras >= 0 ? parsed.extras : null;
  const positives = found + falsePositives;
  return {
    status: 'OK',
    flawsTotal: spec.flaws.length,
    found,
    recall: spec.flaws.length ? found / spec.flaws.length : 0,
    falsePositives,
    nonissuesTotal: spec.nonissues.length,
    precision: positives ? found / positives : null,
    extras,
    flawHits,
    flawQuotes,
    nonissueHits
  };
}

function judgePrompt(spec, critique) {
  const template = fs.readFileSync(path.join(__dirname, 'judge-prompt.md'), 'utf8');
  const flaws = spec.flaws.map(f => `${f.id} (${f.category}): ${f.title}\n${f.explanation}`).join('\n\n');
  const nonissues = spec.nonissues.map(n => `${n.id}: ${n.claim}\nNot a flaw: ${n.whyNotAFlaw}`).join('\n\n');
  return template
    .split('{{FLAWS}}').join(flaws)
    .split('{{NONISSUES}}').join(nonissues)
    .split('{{CRITIQUE}}').join(critique);
}

function writeScore(file, score) {
  fs.writeFileSync(file, JSON.stringify(score, null, 2) + '\n', 'utf8');
}

function main() {
  const [specPath, critiquePath, judgePath, outPath] = process.argv.slice(2);
  if (!specPath || !critiquePath || !judgePath || !outPath) {
    console.error('Usage: node judge.cjs <flaws.json> <blind.md> <judge.txt> <score.json>');
    process.exit(1);
  }
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  const critique = fs.readFileSync(critiquePath, 'utf8');
  const raw = fs.readFileSync(judgePath, 'utf8');
  writeScore(outPath, scoreJudge(raw, critique, spec));
}

module.exports = { scoreJudge, judgePrompt, quoteInCritique, MIN_QUOTE };

if (require.main === module) main();
