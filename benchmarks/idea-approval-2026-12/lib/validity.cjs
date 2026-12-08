'use strict';
// A council run counts only when all three seats returned a report.
// A 402 or an auth failure from a judge makes the whole benchmark invalid.
const fs = require('fs');
const path = require('path');

function paymentOrAuth(text) {
  const s = String(text || '');
  if (/\b402\b/.test(s) || /payment required/i.test(s)) return '402 Payment Required';
  if (/\b401\b/.test(s) || /\bunauthori[sz]ed\b/i.test(s) || /authentication (failed|error|required)/i.test(s) || /not signed in/i.test(s) || /invalid api key/i.test(s)) return 'auth error';
  return '';
}

function councilSeatReport(vet, logText) {
  const researchers = vet && Array.isArray(vet.researchers) ? vet.researchers : [];
  const missing = [];
  for (const r of researchers) {
    if (!r || !r.report) {
      const who = (r && (r.name || (r.seat && r.seat.provider))) || 'seat';
      missing.push(`${who}: ${(r && r.error) || 'no usable report'}`);
    }
  }
  const answered = researchers.filter(r => r && r.report).length;
  if (researchers.length < 3) missing.push(`only ${researchers.length} of 3 seats returned a report`);
  if (vet && vet.allowMissingSeats) missing.push('--allow-missing-seats was set');
  const auth = paymentOrAuth(logText || '');
  if (!vet && auth) missing.push(auth);
  if (!vet && !auth && researchers.length === 0) missing.push('council vet saved no report from the three seats');
  const unique = [...new Set(missing)];
  return { expected: 3, answered, missing: unique, ok: unique.length === 0 && answered >= 3 };
}

function armOf(name) {
  if (name.startsWith('council')) return 'council';
  if (name.startsWith('opus3')) return 'opus3';
  if (name.startsWith('single')) return 'single';
  return '';
}

function seatCompleteness(res) {
  const by = new Map();
  if (!res || !fs.existsSync(res)) return 'Seat completeness: not recorded.';
  for (const idea of fs.readdirSync(res)) {
    const dir = path.join(res, idea);
    let st;
    try { st = fs.statSync(dir); } catch { continue; }
    if (!st.isDirectory()) continue;
    for (const run of fs.readdirSync(dir)) {
      const file = path.join(dir, run, 'seats.json');
      if (!fs.existsSync(file)) continue;
      let seats;
      try { seats = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      const arm = armOf(run);
      if (!arm) continue;
      if (!by.has(arm)) by.set(arm, { runs: 0, complete: 0 });
      const row = by.get(arm);
      row.runs++;
      const expected = typeof seats.expected === 'number' ? seats.expected : (arm === 'council' ? 3 : 1);
      const answered = typeof seats.answered === 'number' ? seats.answered : 0;
      if (answered >= expected) row.complete++;
    }
  }
  if (!by.size) return 'Seat completeness: not recorded.';
  const parts = [];
  for (const arm of ['council', 'single', 'opus3']) {
    const row = by.get(arm);
    if (!row) continue;
    parts.push(`${arm} ${row.complete}/${row.runs} complete`);
  }
  return `Seat completeness: ${parts.join(', ')}.`;
}

function readInvalid(res) {
  const file = path.join(res, 'INVALID.txt');
  if (!fs.existsSync(file)) return '';
  return fs.readFileSync(file, 'utf8').trim();
}

function invalidReport(res) {
  const reason = readInvalid(res) || 'A council run is missing a seat, or a judge returned 402 or an auth error.';
  return [
    '# Idea approval',
    '',
    'This run is invalid. It is not a result. Do not resume it into a scored summary. Start again in a fresh directory.',
    '',
    reason,
    '',
    seatCompleteness(res),
    ''
  ].join('\n');
}

function main() {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'auth') {
    const chunks = [];
    process.stdin.on('data', c => chunks.push(c));
    process.stdin.on('end', () => {
      process.stdout.write(paymentOrAuth(Buffer.concat(chunks).toString()));
    });
    return;
  }
  if (cmd === 'council') {
    let vet = null;
    try { vet = JSON.parse(fs.readFileSync(a, 'utf8')); } catch { vet = null; }
    let log = '';
    try { if (b) log = fs.readFileSync(b, 'utf8'); } catch { log = ''; }
    const report = councilSeatReport(vet, log);
    process.stdout.write(JSON.stringify(report) + '\n');
    process.exit(report.ok ? 0 : 2);
  }
  console.error('Usage: node validity.cjs auth | council <vet.json> [log]');
  process.exit(1);
}

module.exports = { paymentOrAuth, councilSeatReport, seatCompleteness, invalidReport, readInvalid };
if (require.main === module) main();
