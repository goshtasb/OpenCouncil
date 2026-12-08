'use strict';
// Pull the assistant text out of a Grok headless reply.
// `--output-format plain` prints nothing until the final message, so a turn cap or a
// timeout leaves an empty file even when Grok did work. `--output-format json` puts the
// text on `text` and the stop reason next to it, including when the process exits non-zero.

const fs = require('fs');

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function grokText(stdout) {
  const raw = String(stdout || '').trim();
  if (!raw) return { text: '', stopReason: '', error: '', cost_usd: null, served: '' };
  let obj = null;
  try { obj = JSON.parse(raw); } catch { obj = null; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { text: raw, stopReason: '', error: '', cost_usd: null, served: '' };
  }
  const text = String(obj.text || obj.result || '').trim();
  const stopReason = String(obj.stopReason || obj.stop_reason || '');
  const error = obj.type === 'error' ? String(obj.message || 'grok error') : '';
  const served = typeof obj.model === 'string' ? obj.model.trim() : '';
  return { text, stopReason, error, cost_usd: num(obj.total_cost_usd), served };
}

function reasonLine(meta, exitCode) {
  const bits = [];
  if (meta.error) bits.push(meta.error);
  if (meta.stopReason) bits.push('stop ' + meta.stopReason);
  if (exitCode === 142 || exitCode === 124) bits.push('timed out');
  else if (exitCode) bits.push('exit ' + exitCode);
  if (!meta.text) bits.push('empty output');
  return bits.join('; ') || 'empty output';
}

function main() {
  const [file, exitRaw] = process.argv.slice(2);
  const exitCode = Number(exitRaw || 0);
  const stdout = file ? fs.readFileSync(file, 'utf8') : '';
  const meta = grokText(stdout);
  process.stdout.write(JSON.stringify({ ...meta, exit: exitCode, reason: reasonLine(meta, exitCode) }) + '\n');
}

module.exports = { grokText, reasonLine };

if (require.main === module) main();
