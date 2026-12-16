#!/bin/bash
# Rebuild score.json from each saved report.json, that idea's gold.json, and urls.json.
# Does not call a model and does not start a benchmark run.
#
#   bash benchmarks/idea-approval-2026-12/rescore.sh ~/oc-idea-approval-bench3
#   bash benchmarks/idea-approval-2026-12/rescore.sh ~/oc-idea-approval-bench3/results
#
# A bench root is a directory whose results/ holds plan.json. A results directory
# is used as given. INVALID.txt is left in place. Delete it yourself when the
# rewritten scores are the ones you want to summarize.
set -u
BENCH=$(cd "$(dirname "$0")" && pwd)
target=${1:-}
if [ -z "$target" ] || [ "$target" = -h ] || [ "$target" = --help ]; then
  echo "Usage: bash rescore.sh RESULTS_DIR" >&2
  echo "RESULTS_DIR is a results directory, or a bench root that contains results/." >&2
  exit 2
fi
if [ ! -d "$target" ]; then
  echo "No such directory: $target" >&2
  exit 2
fi
if [ -f "$target/results/plan.json" ] || [ -f "$target/results/schedule.txt" ]; then
  target=$target/results
fi
re_wrote=0
failed=0
saw=0
for idea_dir in "$target"/*/; do
  [ -d "$idea_dir" ] || continue
  idea=$(basename "$idea_dir")
  gold=$BENCH/ideas/$idea/gold.json
  for run in "$idea_dir"*/; do
    [ -d "$run" ] || continue
    if [ ! -s "$run/report.json" ] || [ ! -s "$run/urls.json" ]; then
      continue
    fi
    saw=1
    name="$idea/$(basename "$run")"
    if [ ! -f "$gold" ]; then
      echo "No gold file for $name" >&2
      failed=$((failed + 1))
      continue
    fi
    if node "$BENCH/lib/score.cjs" "$run/report.json" "$gold" "$run/urls.json" "$run/score.json"; then
      re_wrote=$((re_wrote + 1))
      printf 'scored %s\n' "$name"
    else
      echo "Could not score $name" >&2
      failed=$((failed + 1))
    fi
  done
done
if [ "$saw" -eq 0 ]; then
  echo "No run with report.json and urls.json under $target" >&2
  exit 1
fi
printf 'Rewrote %s score.json file(s) from report.json, gold.json, and urls.json.\n' "$re_wrote"
if [ -f "$target/INVALID.txt" ]; then
  echo "INVALID.txt is still there. This command does not remove it."
  echo "When the rewritten scores are OK and that file is the false crash, delete it, then run:"
  echo "  node $BENCH/lib/summarize.cjs $target <bench-root>/summary.md"
fi
if [ "$failed" -ne 0 ]; then
  exit 1
fi
exit 0
