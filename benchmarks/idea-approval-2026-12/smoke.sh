#!/usr/bin/env bash
# One live `council vet` before a pilot. It calls the real CLIs.
# Each seat gets the same 900s cap as `council vet` and the benchmark council arm.
# Research runs in parallel, then one merge, so a full run can take about 30 minutes.
# A 90s cap cut Gemini and Claude off while the turn was still going.
# Prints one OK or FAIL line per seat and the path of its raw output.
# Not part of CI.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=${SMOKE_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/opencouncil-smoke.XXXXXX")}
TIMEOUT=900
mkdir -p "$OUT"
echo "smoke out: $OUT"
echo "each seat: ${TIMEOUT}s (same cap as council vet; research in parallel, then one merge)"
set +e
node "$ROOT/bin/council.js" vet "Quibi replay" --timeout "$TIMEOUT" -o "$OUT"
code=$?
set -e
node - "$OUT" "$code" <<'JS'
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
const code = Number(process.argv[3]);
let vet = null;
try { vet = JSON.parse(fs.readFileSync(path.join(dir, 'vet.json'), 'utf8')); } catch { /* preflight or a crash before any seat */ }
const seats = [];
if (vet && Array.isArray(vet.researchers)) {
  const providers = vet.researchers.map(r => (r.seat && r.seat.provider) || 'unknown');
  vet.researchers.forEach((r, i) => {
    const provider = providers[i];
    const same = providers.filter(p => p === provider).length;
    const name = same > 1 ? `research-${i + 1}-${provider}` : provider;
    seats.push({ name, ok: !!(r.report && !r.error) });
  });
  const merger = (vet.merger && vet.merger.provider) || 'merger';
  seats.push({ name: `${merger}-merge`, ok: !!vet.report });
}
if (!seats.length) {
  console.log(`FAIL preflight or harness (exit ${code}); no vet.json in ${dir}`);
  process.exit(1);
}
let failed = 0;
for (const seat of seats) {
  const raw = path.join(dir, `seat-${seat.name}.raw.txt`);
  const mark = seat.ok && fs.existsSync(raw) ? 'OK' : 'FAIL';
  if (mark === 'FAIL') failed++;
  console.log(`${seat.name} ${mark} ${raw}`);
}
process.exit(failed ? 1 : 0);
JS
