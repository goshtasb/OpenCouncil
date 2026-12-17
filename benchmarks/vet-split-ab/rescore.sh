#!/bin/bash
# Rebuild score.json from each saved report.json, that idea's gold.json, and urls.json,
# then rebuild summary.md and summary.json from those scores and the specialist packets.
# Does not call a model. Does not delete INVALID.txt.
#
#   bash benchmarks/vet-split-ab/rescore.sh ~/oc-vet-split-ab
#   bash benchmarks/vet-split-ab/rescore.sh ~/oc-vet-split-ab/results
set -u
BENCH=$(cd "$(dirname "$0")" && pwd)
target=${1:-}
if [ -z "$target" ] || [ "$target" = -h ] || [ "$target" = --help ]; then
  echo "Usage: bash rescore.sh RESULTS_DIR" >&2
  echo "RESULTS_DIR is a results directory, or a bench root that contains results/." >&2
  exit 2
fi
node "$BENCH/lib/run.cjs" rescore "$target"
exit $?
