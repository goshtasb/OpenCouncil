'use strict';
// Builds the text the judge is allowed to see. The judge must not learn which arm produced it,
// so vendor names, model ids and the "who was who" section never reach this text.
const fs = require('fs');

const CRITIC_HEADINGS = ['STRONGEST VERSION', 'WEAKEST POINTS', 'WHAT TO ADD', 'OPEN QUESTIONS'];
const MERGED_HEADINGS = ['POLISHED IDEA', 'WHAT CHANGED', 'DISAGREEMENTS', 'OPEN QUESTIONS FOR YOU'];

function identityRe() {
  return /\b(claude|gemini|grok|antigravity|openai|chatgpt|fable|opus|sonnet|haiku|anthropic)\b|gemini[\w.-]*|grok-\d[\w.-]*|claude-[\w.-]+/gi;
}

function sectionsOf(text, headings) {
  const out = {};
  for (const h of headings) out[h] = '';
  let current = null;
  const buf = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*#{1,4}\s*\**\s*(.+?)\s*\**\s*:?\s*$/.exec(line);
    const hit = m ? headings.find(h => h.toLowerCase() === m[1].replace(/\*+/g, '').trim().toLowerCase()) : undefined;
    if (hit) { current = hit; buf[hit] = buf[hit] || []; continue; }
    if (current) buf[current].push(line);
  }
  for (const h of headings) if (buf[h]) out[h] = buf[h].join('\n').trim();
  return out;
}

/** Removes names that would tell the judge which model or product it is reading. */
function stripIdentity(text) {
  return String(text || '').replace(identityRe(), 'a model');
}

function assertBlind(text) {
  const left = text.match(identityRe());
  if (left) throw new Error(`blind text still names a model (${left.slice(0, 3).join(', ')})`);
  return text;
}

/**
 * What the council found, as the user can read it: each critic's weakest points and open questions,
 * then the merge's changes, disagreements and open questions. The rewritten pitch is left out; a
 * flaw counts when the council calls it a problem, not when the pitch happens to mention it.
 * Critic letters stay. Names do not.
 */
function councilBlind(polish) {
  const critics = (polish.critics || []).filter(c => c && c.label);
  critics.sort((a, b) => String(a.label).localeCompare(String(b.label)));
  const blocks = [];
  for (const c of critics) {
    const sec = c.sections && c.sections['WEAKEST POINTS']
      ? c.sections
      : sectionsOf(c.text || '', CRITIC_HEADINGS);
    blocks.push(`## Critic ${c.label}, weakest points`, '', sec['WEAKEST POINTS'] || '(none)', '');
    blocks.push(`## Critic ${c.label}, open questions`, '', sec['OPEN QUESTIONS'] || '(none)', '');
  }
  const merged = sectionsOf(polish.merged || '', MERGED_HEADINGS);
  blocks.push('## What changed', '', merged['WHAT CHANGED'] || '(none)', '');
  blocks.push('## Disagreements', '', merged['DISAGREEMENTS'] || '(none)', '');
  blocks.push('## Open questions', '', merged['OPEN QUESTIONS FOR YOU'] || '(none)', '');
  return assertBlind(stripIdentity(blocks.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'));
}

function singleBlind(text) {
  return assertBlind(stripIdentity(String(text || '').trim() + '\n'));
}

function main() {
  const [kind, src, dest] = process.argv.slice(2);
  if (!kind || !src || !dest) {
    console.error('Usage: node blind.cjs <council|single> <source> <dest>');
    process.exit(1);
  }
  const raw = fs.readFileSync(src, 'utf8');
  const text = kind === 'council' ? councilBlind(JSON.parse(raw)) : singleBlind(raw);
  fs.writeFileSync(dest, text, 'utf8');
}

module.exports = { councilBlind, singleBlind, stripIdentity, sectionsOf };

if (require.main === module) main();
