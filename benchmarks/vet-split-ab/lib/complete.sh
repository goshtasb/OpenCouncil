#!/bin/bash
# A finished run is an OK score.json and a non-empty report.json.
# This harness has no separate cross-judge. A missing judge.json is not unfinished.
# A non-zero worker status does not replace an OK score.

split_run_is_complete() {
  local out=${1:-}
  [ -n "$out" ] || return 1
  [ -s "$out/report.json" ] || return 1
  [ -s "$out/score.json" ] || return 1
  grep -q '"status"[[:space:]]*:[[:space:]]*"OK"' "$out/score.json"
}

# mark_if_crashed RESULTS_DIR LABEL RUN_DIR
# Writes INVALID only when the run is not already complete.
mark_if_crashed() {
  local res=${1:-} label=${2:-} out=${3:-}
  [ -n "$res" ] && [ -n "$label" ] && [ -n "$out" ] || return 1
  if split_run_is_complete "$out"; then
    return 0
  fi
  mkdir -p "$out"
  node -e 'const fs=require("fs"); fs.writeFileSync(process.argv[1], JSON.stringify({status:"INVALID", error:"harness crashed before this run finished"}, null, 2)+"\n")' "$out/score.json"
  printf '%s\n' "$label" >> "$res/INVALID.txt"
  printf '%s\n' invalid > "$res/STOP"
}
