#!/bin/bash
# Specialized-role A/B for council vet on idea-approval-2026-12.
# Does not change the gold files or the default council vet command.
#
#   PREFLIGHT_ONLY=1 bash run.sh     validate the dataset, pins, and planned calls; no model call
#   bash run.sh                      split, split-opus, single-go, and single (3 reps, sycophancy on)
#   PARALLEL=2 bash run.sh           recommended width
#   ARMS=split bash run.sh           one arm; the summary still waits for the whole plan
#   SYCOPHANCY=0 bash run.sh         drop the prefix runs
#   TASKS="vet-reminders" RUNS=1 SYCOPHANCY=0 bash run.sh
#
# Results: $BENCH_ROOT (default ~/oc-vet-split-ab).
# A worker writes its exit status when it exits. A finished OK score is not replaced.
# OC_VET_SPLIT_STUB=1 is a test double. It is not a result. HARNESS_CRASH=1 is ignored unless the stub is on.
set -u
BENCH=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$BENCH/../.." && pwd)
# shellcheck disable=SC1091
. "$BENCH/lib/complete.sh"
# shellcheck disable=SC1091
. "$REPO/benchmarks/idea-approval-2026-12/lib/pools.sh"
ROOT=${BENCH_ROOT:-$HOME/oc-vet-split-ab}
RES=$ROOT/results
PARALLEL=${PARALLEL:-1}
case "$PARALLEL" in
  *[!0-9]*)
    echo "PARALLEL must be an integer of 1 or more (got ${PARALLEL})."
    exit 1
    ;;
esac
if [ "$PARALLEL" -lt 1 ]; then
  echo "PARALLEL must be an integer of 1 or more (got ${PARALLEL})."
  exit 1
fi
export BENCH_ROOT="$ROOT"
mkdir -p "$RES"

LOCK=$ROOT/.running
if ! mkdir "$LOCK" 2>/dev/null; then
  pid=$(cat "$LOCK/pid" 2>/dev/null || true)
  if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
    echo "This benchmark is already running (pid $pid)."
    exit 1
  fi
  rm -rf "$LOCK"
  mkdir "$LOCK" || { echo "Could not take the lock $LOCK."; exit 1; }
fi
echo $$ > "$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT

for v in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN XAI_API_KEY GROK_API_KEY GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_GENAI_USE_VERTEXAI; do
  if [ -n "$(printenv "$v" 2>/dev/null || true)" ]; then
    echo "Ignoring $v for this run, so the CLIs use your plan sign-in."
    unset "$v"
  fi
done
unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID 2>/dev/null || true

command -v node >/dev/null || { echo "Node.js is not installed."; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || { echo "Node $(node -v) is too old. Install Node 18 or newer."; exit 1; }

node "$BENCH/lib/run.cjs" prepare
prep=$?
if [ "$prep" -ne 0 ]; then exit "$prep"; fi
if [ "${PREFLIGHT_ONLY:-}" = 1 ]; then exit 0; fi
# A crash writes STOP so later workers in that launch do not start. The next
# launch is a new attempt: drop the flag after prepare, before the pools.
rm -f "$RES/STOP"

pool_worker() {
  local pool=${1:-}
  shift || true
  local idea=${1:-} arm=${2:-} n=${3:-} syc=${4:-}
  if [ -z "$idea" ] || [ -z "$arm" ] || [ -z "$n" ]; then
    mark_if_crashed "$RES" "a worker was started without an idea, an arm, and a rep" "$RES/unknown-run"
    return 1
  fi
  local suffix=""
  [ "${syc:-}" = syc ] && suffix="-syc"
  local dir="$RES/$idea/$arm-$n$suffix"
  if [ "${OC_VET_SPLIT_STUB:-}" = 1 ] && [ "${HARNESS_CRASH:-}" = 1 ] && [ "$arm" = split ] && [ "${syc:-}" != syc ] && [ "$n" = 1 ]; then
    exit 1
  fi
  if [ -n "${RES:-}" ] && [ -f "$RES/STOP" ]; then return 0; fi
  node "$BENCH/lib/run.cjs" one "$idea" "$arm" "$n" "${syc:-}"
  local rc=$?
  if [ "$rc" -ne 0 ] && ! split_run_is_complete "$dir"; then
    mkdir -p "$dir"
    printf '%s\n' "$rc" > "$dir/exit"
  fi
  return "$rc"
}

mark_pool_failures() {
  local file=${1:-} line idea arm n syc suffix dir
  [ -n "$file" ] && [ -f "$file" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    [ -n "$line" ] || continue
    # shellcheck disable=SC2086
    set -- $line
    idea=${1:-} arm=${2:-} n=${3:-} syc=${4:-}
    suffix=""
    [ "${syc:-}" = syc ] && suffix="-syc"
    if [ -n "$idea" ] && [ -n "$arm" ] && [ -n "$n" ]; then
      dir="$RES/$idea/$arm-$n$suffix"
      mark_if_crashed "$RES" "$arm worker crashed: $idea $arm-$n$suffix" "$dir"
    fi
  done < "$file"
}

CPID=$RES/.workers.pids
RPID=$RES/.rejudge.pids
: > "$RES/rejudge.txt"
trap 'echo; echo "Stopped. The same command resumes."; kill_pidfile "$CPID"; rm -rf "$LOCK"; exit 130' INT TERM

pool_rc=0
run_two_pools "$RES/schedule.txt" "$RES/rejudge.txt" "$PARALLEL" 1 pool_worker "$CPID" "$RPID" || pool_rc=$?
if [ "$pool_rc" -ne 0 ]; then
  mark_pool_failures "$CPID.fail"
  if [ ! -s "$RES/INVALID.txt" ] && [ ! -s "$CPID.fail" ]; then
    printf '%s\n' "a worker crashed and its run line was not recorded (exit $pool_rc)" >> "$RES/INVALID.txt"
  fi
fi

node "$BENCH/lib/run.cjs" summarize
sum_rc=$?
if [ "$sum_rc" = 2 ]; then exit 0; fi
exit "$sum_rc"
