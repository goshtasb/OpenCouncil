#!/bin/bash
# Setup (d), council direct. Does not rerun setups (a), (b), or (c).
#   bash run-council-direct.sh                  probe, then every issue, then council-direct-summary.md
#   PREFLIGHT_ONLY=1 bash run-council-direct.sh probe the three pins, print the call ceiling, stop
#   bash run-council-direct.sh --dry-run        print the call ceiling without probing or calling
#   ISSUES=01 bash run-council-direct.sh        one issue (the gate waits until all 30 are scored)
#   BENCH_ROOT=$HOME/oc-spec-ambiguity          reads finished results from this directory
# Re-running skips a call whose parsed.json says ok, and a list whose score.json says OK.
# Opus is not called when the saved setup (c) prompt.md is byte-identical.
# API keys in the environment are unset so the CLIs use their plan sign-ins.
set -u
BENCH=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$BENCH/../.." && pwd)
ROOT=${BENCH_ROOT:-$HOME/oc-spec-ambiguity}
DRY=0
for arg in "$@"; do
  if [ "$arg" = "--dry-run" ]; then DRY=1; fi
done
mkdir -p "$ROOT"
if [ "$DRY" != 1 ]; then
  LOCK=$ROOT/.running
  if ! mkdir "$LOCK" 2>/dev/null; then
    pid=$(cat "$LOCK/pid" 2>/dev/null || true)
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      echo "This benchmark is already running (pid $pid). Let it finish, or stop it, then run the same command."
      exit 1
    fi
    rm -rf "$LOCK"
    mkdir "$LOCK"
  fi
  echo $$ > "$LOCK/pid"
  trap 'rm -rf "$LOCK"' EXIT
fi

for v in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN XAI_API_KEY GROK_API_KEY GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_GENAI_USE_VERTEXAI; do
  if [ -n "$(printenv "$v" 2>/dev/null || true)" ]; then
    echo "Ignoring $v for this run, so the CLIs use your plan sign-in."
    unset "$v"
  fi
done
unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID 2>/dev/null || true

command -v node >/dev/null || { echo "Node.js is not installed."; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || { echo "Node $(node -v) is too old. Install Node 18 or newer."; exit 1; }
if [ "$DRY" != 1 ]; then
  [ -f "$REPO/dist/seats/confirm.js" ] || { echo "This checkout is not built. Run: cd $REPO && npm ci && npm run build"; exit 1; }
fi
if [ -n "${DATASET_FILE:-}" ]; then
  [ -f "$DATASET_FILE" ] || { echo "DATASET_FILE does not exist: $DATASET_FILE"; exit 1; }
else
  [ -f "$BENCH/dataset/issues.json" ] || { echo "The dataset is missing: $BENCH/dataset/issues.json"; exit 1; }
fi

export BENCH_ROOT="$ROOT"
cd "$REPO"
node "$BENCH/lib/run-council-direct.cjs" "$@"
exit $?
