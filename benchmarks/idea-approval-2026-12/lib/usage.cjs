'use strict';
// Wall time is always recorded. Tokens and cost are copied only from usage JSON
// a CLI actually wrote. Missing fields stay null. Nothing is priced by hand.
const fs = require('fs');
const path = require('path');

function objectsIn(text) {
  const found = [];
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '{') continue;
    for (let j = s.length - 1; j > i; j--) {
      if (s[j] !== '}') continue;
      try { found.push(JSON.parse(s.slice(i, j + 1))); break; } catch { /* keep looking */ }
    }
  }
  return found;
}

function add(into, n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return into;
  return (into || 0) + n;
}

/** Sum Claude-style usage objects found in `text`. Returns nulls when none are present. */
function usageFromText(text) {
  let cost = null;
  let input = null;
  let output = null;
  for (const obj of objectsIn(text)) {
    if (typeof obj.total_cost_usd === 'number') cost = add(cost, obj.total_cost_usd);
    const u = obj.usage || {};
    const inputN = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    const outputN = u.output_tokens || 0;
    if (u.input_tokens != null || u.cache_read_input_tokens != null || u.cache_creation_input_tokens != null) input = add(input, inputN);
    if (u.output_tokens != null) output = add(output, outputN);
  }
  return { cost_usd: cost, input_tokens: input, output_tokens: output };
}

function writeUsage(dir, wallSeconds) {
  const names = ['cli.log', 'judge.txt', 'judge.err', 'cross.txt', 'cross.err'];
  let cost = null;
  let input = null;
  let output = null;
  for (const name of names) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    const part = usageFromText(fs.readFileSync(file, 'utf8'));
    if (part.cost_usd != null) cost = add(cost, part.cost_usd);
    if (part.input_tokens != null) input = add(input, part.input_tokens);
    if (part.output_tokens != null) output = add(output, part.output_tokens);
  }
  const doc = {
    wall_seconds: Number(wallSeconds),
    cost_usd: cost,
    input_tokens: input,
    output_tokens: output
  };
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify(doc, null, 2) + '\n');
  return doc;
}

function main() {
  const [dir, seconds] = process.argv.slice(2);
  if (!dir || seconds == null) {
    console.error('Usage: node usage.cjs <run dir> <wall seconds>');
    process.exit(1);
  }
  writeUsage(dir, seconds);
}

module.exports = { usageFromText, writeUsage };

if (require.main === module) main();
