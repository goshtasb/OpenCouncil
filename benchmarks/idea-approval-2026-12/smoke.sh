#!/usr/bin/env bash
# One short live `council vet` before a pilot. It calls the real CLIs.
# Each seat is capped at 90s. Research runs in parallel, then one merge,
# so the wall clock stays under 5 minutes when the CLIs answer.
# Prints one OK or FAIL line per seat and the path of its raw output.
# Not part of CI.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=${SMOKE_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/opencouncil-smoke.XXXXXX")}
mkdir -p "$OUT"
echo "smoke out: $OUT"
set +e
node "$ROOT/bin/council.js" vet "Quibi replay" --timeout 90 -o "$OUT"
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
