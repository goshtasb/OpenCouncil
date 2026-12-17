#!/bin/bash
# Week 1 spec-ambiguity run. Prompts the signed-in claude, agy, and grok CLIs.
#   bash run.sh                     preflight, then every issue, then summary.md
#   PREFLIGHT_ONLY=1 bash run.sh    probe the three pins and stop
#   ISSUES=01 bash run.sh           one issue (the gate waits until all 30 are scored)
#   BENCH_ROOT=$HOME/oc-spec-ambiguity
# Re-running skips a call whose parsed.json says ok, and a setup whose score.json says OK.
# API keys in the environment are unset so the CLIs use their plan sign-ins.
set -u
BENCH=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$BENCH/../.." && pwd)
ROOT=${BENCH_ROOT:-$HOME/oc-spec-ambiguity}
mkdir -p "$ROOT"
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

for v in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN XAI_API_KEY GROK_API_KEY GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_GENAI_USE_VERTEXAI; do
  if [ -n "$(printenv "$v" 2>/dev/null || true)" ]; then
    echo "Ignoring $v for this run, so the CLIs use your plan sign-in."
    unset "$v"
  fi
done
unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID 2>/dev/null || true

command -v node >/dev/null || { echo "Node.js is not installed."; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || { echo "Node $(node -v) is too old. Install Node 18 or newer."; exit 1; }
[ -f "$REPO/dist/seats/confirm.js" ] || { echo "This checkout is not built. Run: cd $REPO && npm ci && npm run build"; exit 1; }
if [ -n "${DATASET_FILE:-}" ]; then
  [ -f "$DATASET_FILE" ] || { echo "DATASET_FILE does not exist: $DATASET_FILE"; exit 1; }
else
  [ -f "$BENCH/dataset/issues.json" ] || { echo "The dataset is missing: $BENCH/dataset/issues.json"; exit 1; }
fi

export BENCH_ROOT="$ROOT"
cd "$REPO"
node "$BENCH/lib/run.cjs"
exit $?
