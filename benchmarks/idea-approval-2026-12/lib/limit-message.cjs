'use strict';
// Turns a CLI usage-limit reply into one sentence. A limit is not a score and not a reason
// to switch models. Prints nothing and exits 1 when the text is not a limit.

const LIMIT = /usage limit|limit reached|hit your [\w .'-]{0,40}limit|weekly limit|rate.?limit|\bquota\b|resource.?exhausted|too many requests|credit balance|out of credits|exceeded your|out of (extra )?usage|try again (later|in)/i;

function textOf(raw) {
  const s = String(raw || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(s.slice(start, end + 1));
      const bits = [parsed.result, parsed.error, parsed.message].filter(v => typeof v === 'string');
      if (bits.length) return bits.join('\n');
    } catch { /* the reply is not JSON */ }
  }
  return s;
}

function resetWhen(text) {
  const patterns = [
    /resets?\s+(?:at|on|in)\s+([^"\n.]{1,80})/i,
    /\buntil\s+([^"\n.]{1,80})/i,
    /try again\s+(?:at|in|on)\s+([^"\n.]{1,80})/i,
    /available again\s+(?:at|in|on)?\s*([^"\n.]{1,80})/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1].replace(/\s+/g, ' ').trim();
  }
  return '';
}

/** Empty string when `raw` is not a usage limit. Otherwise "limit hit, resets <when>". */
function limitMessage(raw) {
  const text = textOf(raw);
  if (!LIMIT.test(text)) return '';
  const when = resetWhen(text);
  return when ? `limit hit, resets ${when}` : 'limit hit, reset time not in the reply';
}

function main() {
  const fs = require('fs');
  const msg = limitMessage(fs.readFileSync(0, 'utf8'));
  if (!msg) process.exit(1);
  process.stdout.write(msg + '\n');
}

module.exports = { limitMessage };

if (require.main === module) main();
