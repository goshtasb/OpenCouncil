#!/bin/bash
# council polish (the product, default seats, no rebuttal) vs one Claude Fable 5.2 agent,
# on five specs with seeded flaws. Pre-registered in README.md. Re-running resumes.
#
#   bash run.sh                     both arms. summary.md only when both have finished
#   ARMS=council                    the three council seats only
#   ARMS=single                     the Fable arm only, after its plan limit resets
#   PREFLIGHT_ONLY=1 bash run.sh    check the CLIs this arm needs, then stop
#   RUNS_COUNCIL=3 RUNS_SINGLE=5    runs per task (these are the defaults)
#   PARALLEL=2                      runs at once
#   CROSSCHECK=0                    skip the Grok second judge
#   SINGLE_CANDIDATES="claude-fable-5-2 fable"
#   JUDGE_CANDIDATES="gemini-4-neon gemini-4-neon-high gemini-4-neon-xhigh"
#
# claude-fable-5-2-xhigh is not a candidate: Claude says to pick a different model.
# A Fable usage limit does not switch the single arm to a weaker model.
#
# Nothing is pushed. Results stay in $BENCH_ROOT (default ~/oc-polish-critique).
# A run that errors, times out or hits a usage limit is not scored and is not a miss.
# With no ARMS set, one command runs the council and the single arm.
set -u
BENCH=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$BENCH/../.." && pwd)
ROOT=${BENCH_ROOT:-$HOME/oc-polish-critique}
RES=$ROOT/results
RUNS_COUNCIL=${RUNS_COUNCIL:-3}
RUNS_SINGLE=${RUNS_SINGLE:-5}
PARALLEL=${PARALLEL:-2}
CROSSCHECK=${CROSSCHECK:-1}
COUNCIL_TIMEOUT=${COUNCIL_TIMEOUT:-1200}
SINGLE_TIMEOUT=${SINGLE_TIMEOUT:-600}
JUDGE_TIMEOUT=${JUDGE_TIMEOUT:-360}
ARMS=${ARMS:-"council single"}
SINGLE_CANDIDATES=${SINGLE_CANDIDATES:-"claude-fable-5-2 fable"}
JUDGE_CANDIDATES=${JUDGE_CANDIDATES:-"gemini-4-neon gemini-4-neon-high gemini-4-neon-xhigh"}
TASKS="realtime-collab-editor drone-delivery-service decentralized-identity ai-hiring-platform carbon-offset-marketplace"
mkdir -p "$RES"

# Job control so `jobs -rp` can see background runs in this script.
set -m

LOCK=$ROOT/.running
if ! mkdir "$LOCK" 2>/dev/null; then
  p=$(cat "$LOCK/pid" 2>/dev/null || true)
  if [ -n "${p:-}" ] && kill -0 "$p" 2>/dev/null; then echo "This benchmark is already running (pid $p)."; exit 1; fi
  rm -rf "$LOCK"; mkdir "$LOCK" || { echo "Could not take the lock $LOCK."; exit 1; }
fi
echo $$ > "$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT

say() { printf '%s\n' "$*" | tee -a "$RES/preflight.txt"; }
die() { say "STOP: $*"; exit 1; }
with_timeout() { local s=$1; shift; perl -e 'alarm shift; exec @ARGV or die "exec failed: $!"' "$s" "$@"; }

LIMIT_RE='usage limit|limit reached|hit your [[:alnum:] ._-]{0,40}limit|weekly limit|rate.?limit|quota|resource.?exhausted|too many requests|credit balance|out of credits|exceeded your|out of (extra )?usage|try again (later|in)'
SIGNIN_RE='accounts\.google\.com|paste (this|the) code|authorization code|to complete authentication|(sign|log) ?in (again|required|to continue)|not (signed|logged) in|re-?authenticat'

for v in ANTHROPIC_API_KEY XAI_API_KEY GROK_API_KEY GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_GENAI_USE_VERTEXAI; do
  if [ -n "$(printenv "$v" 2>/dev/null || true)" ]; then echo "Ignoring $v for this run, so the seats use plan sign-ins."; unset "$v"; fi
done
unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID 2>/dev/null || true
: > "$RES/preflight.txt"
rm -f "$RES/STOP"

command -v node >/dev/null || die "Node.js is not installed."
command -v perl >/dev/null || die "perl is not installed (used only for the timeout)."
[ -f "$REPO/dist/polish/prompts.js" ] || die "This checkout is not built. Run: cd $REPO && npm ci && npm run build"
# Each arm is checked for the CLIs it actually calls. A Fable limit must not block the council.
NEED_CLAUDE=0; NEED_AGY=0; NEED_GROK=0
[[ " $ARMS " == *" council "* || " $ARMS " == *" single "* ]] && NEED_CLAUDE=1
[[ " $ARMS " == *" council "* || " $ARMS " == *" single "* ]] && NEED_AGY=1
[[ " $ARMS " == *" council "* ]] && NEED_GROK=1
[[ " $ARMS " == *" single "* && "$CROSSCHECK" = 1 ]] && NEED_GROK=1
[ "$NEED_CLAUDE" = 1 ] && { command -v claude >/dev/null || die "Claude Code is not installed. This arm needs it."; }
[ "$NEED_AGY" = 1 ] && { command -v agy >/dev/null || die "The Antigravity CLI (agy) is not installed. This arm needs it."; }
[ "$NEED_GROK" = 1 ] && { command -v grok >/dev/null || die "The Grok CLI is not installed. This arm needs it."; }

# One-word ping. Prints "ok", or a short failure. Status 2 is a sign-in prompt.
# Status 3 is a usage limit; the printed line is "limit hit, resets <when>".
limit_line() {
  printf '%s' "$1" | node "$BENCH/lib/limit-message.cjs" 2>/dev/null
}
ping_claude() {
  local out code=0 msg
  out=$(cd /tmp && with_timeout 180 claude -p --model "$1" --permission-mode plan --tools '' --strict-mcp-config --output-format json "Reply with the single word ok." 2>&1) || code=$?
  msg=$(limit_line "$out") && { printf '%s' "$msg"; return 3; }
  [ "$code" = 0 ] && { printf ok; return 0; }
  printf '%s' "$out" | tr '\n' ' ' | tail -c 200
  return 1
}
ping_agy() {
  local out code=0 msg
  out=$(cd /tmp && with_timeout 180 agy -p "Reply with the single word ok." --output-format text --print-timeout 150s --disable-slash-commands --mode plan --dangerously-skip-permissions --model "$1" < /dev/null 2>&1) || code=$?
  msg=$(limit_line "$out") && { printf '%s' "$msg"; return 3; }
  if printf '%s' "$out" | grep -qiE "$SIGNIN_RE"; then echo signin; return 2; fi
  if [ "$code" = 0 ] && printf '%s' "$out" | grep -qiE '(^|[^[:alnum:]])ok([^[:alnum:]]|$)'; then echo ok; return 0; fi
  printf '%s' "$out" | tr '\n' ' ' | tail -c 200; return 1
}
ping_grok() {
  local out code=0 msg
  out=$(cd /tmp && with_timeout 180 grok -p "Reply with the single word ok." --tools none --deny '*' --max-turns 4 2>&1) || code=$?
  msg=$(limit_line "$out") && { printf '%s' "$msg"; return 3; }
  [ "$code" = 0 ] && { printf ok; return 0; }
  printf '%s' "$out" | tr '\n' ' ' | tail -c 200
  return 1
}

say "== Preflight $(date '+%Y-%m-%d %H:%M %Z')"
say "node $(node -v), $(uname -sm)"
say "open-council $(git -C "$REPO" rev-parse --short HEAD 2>/dev/null || echo unknown) ($(git -C "$REPO" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown))"

case " $ARMS " in
  *" council "*|*" single "*) ;;
  *) die "ARMS must be \"council\", \"single\", or \"council single\" (the default, which runs both).";;
esac

SINGLE_MODEL=""
COUNCIL_CLAUDE=""
# Council first. Its Claude seat is the product default (opus), which is on this plan.
# The Fable single arm is a different call and must not block these three seats.
if [[ " $ARMS " == *" council "* ]]; then
  COUNCIL_CLAUDE=$(node -e 'const {DEFAULT_MODELS}=require(process.argv[1]); process.stdout.write(DEFAULT_MODELS["claude-code"])' "$REPO/dist/setup.js") || die "Could not read the council's Claude model from this build."
  out=$(ping_claude "$COUNCIL_CLAUDE"); rc=$?
  if [ "$rc" = 0 ]; then
    say "   council Claude seat -> $COUNCIL_CLAUDE (the product default; it answered)"
  elif [ "$rc" = 3 ]; then
    die "$out. The council's Claude seat is \"$COUNCIL_CLAUDE\". That run is not scored."
  else
    die "The council's Claude seat is \"$COUNCIL_CLAUDE\" and it did not answer: $(printf '%s' "$out" | tr '\n' ' ' | cut -c1-180)"
  fi
fi

if [[ " $ARMS " == *" single "* ]]; then
  last_limit=""
  for c in $SINGLE_CANDIDATES; do
    out=$(ping_claude "$c"); rc=$?
    if [ "$rc" = 0 ]; then SINGLE_MODEL=$c; break; fi
    if [ "$rc" = 3 ]; then last_limit=$out; say "   single candidate $c -> $out"; continue; fi
    say "   single candidate $c -> no answer: $(printf '%s' "$out" | tr '\n' ' ' | cut -c1-180)"
  done
  if [ -z "$SINGLE_MODEL" ]; then
    if [ -n "$last_limit" ]; then
      die "$last_limit. The single arm stays on Fable 5.2 and will not switch to a weaker model. Run ARMS=council to grade the council now, and ARMS=single after the reset."
    fi
    die "No Claude Fable 5.2 id answered ($SINGLE_CANDIDATES). claude-fable-5-2-xhigh is not a candidate. This script will not substitute a weaker model."
  fi
  say "   single arm -> $SINGLE_MODEL"
fi

JUDGE_MODEL=""
if [ "$NEED_AGY" = 1 ]; then
  for c in $JUDGE_CANDIDATES; do
    out=$(ping_agy "$c"); rc=$?
    [ "$rc" = 0 ] && { JUDGE_MODEL=$c; break; }
    [ "$rc" = 2 ] && die "Antigravity wants a sign-in. Run \`agy\` in a terminal, sign in, then rerun."
    [ "$rc" = 3 ] && die "$out. The judge will not switch to a weaker Gemini."
    say "   judge candidate $c -> no answer: $(printf '%s' "$out" | tr '\n' ' ' | cut -c1-180)"
  done
  [ -n "$JUDGE_MODEL" ] || die "No Gemini 4 Neon id answered ($JUDGE_CANDIDATES). The primary judge is that model. This script will not fall back to a weaker Gemini."
  say "   primary judge -> $JUDGE_MODEL"
fi

if [ "$NEED_GROK" = 1 ]; then
  out=$(ping_grok); rc=$?
  if [ "$rc" = 3 ]; then die "$out. Grok will not be replaced with a weaker model."; fi
  [ "$rc" = 0 ] || die "Grok did not answer: $(printf '%s' "$out" | tr '\n' ' ' | cut -c1-180). This arm needs it."
  say "   grok -> ok"
fi
printf 'single=%s\ncouncil_claude=%s\narms=%s\njudge=%s\ncrosscheck=%s\n' "$SINGLE_MODEL" "$COUNCIL_CLAUDE" "$ARMS" "$JUDGE_MODEL" "$CROSSCHECK" > "$RES/meta.txt"

if [ "${PREFLIGHT_ONLY:-}" = 1 ]; then say "Preflight only. No spec was graded."; exit 0; fi

if [ -f "$RES/plan.json" ]; then
  node -e '
    const fs = require("fs");
    const plan = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const tasks = process.argv[2].split(/\s+/);
    const same = plan.council === Number(process.argv[3]) && plan.single === Number(process.argv[4]) && plan.tasks.join(" ") === tasks.join(" ");
    if (!same) {
      console.error("This results folder was started with a different run plan. Keep RUNS_COUNCIL, RUNS_SINGLE, and the task list the same for both arms.");
      process.exit(1);
    }
  ' "$RES/plan.json" "$TASKS" "$RUNS_COUNCIL" "$RUNS_SINGLE" || die "Run plan mismatch."
else
  node -e '
    const fs = require("fs");
    const tasks = process.argv[1].split(/\s+/);
    fs.writeFileSync(process.argv[4], JSON.stringify({ tasks, council: Number(process.argv[2]), single: Number(process.argv[3]) }, null, 2) + "\n");
  ' "$TASKS" "$RUNS_COUNCIL" "$RUNS_SINGLE" "$RES/plan.json"
fi

mark() { # file status detail
  node -e 'const fs=require("fs"); fs.writeFileSync(process.argv[1], JSON.stringify({status:process.argv[2], error:process.argv[3]||""}, null, 2)+"\n")' "$1" "$2" "${3:-}"
}

limited() { # logfile
  [ -f "$1" ] && grep -qiE "$LIMIT_RE" "$1"
}

run_one() { # task arm n
  local task=$1 arm=$2 n=$3
  local out=$RES/$task/$arm-$n
  local spec=$BENCH/tasks/$task/spec.md
  mkdir -p "$out"
  if [ -f "$out/score.json" ] && grep -q '"status": "OK"' "$out/score.json"; then return 0; fi
  if [ "$arm" = council ]; then
    say "council $task $n"
    if ! with_timeout "$COUNCIL_TIMEOUT" node "$REPO/bin/council.js" polish --file "$spec" -o "$out" > "$out/cli.log" 2>&1; then
      if limited "$out/cli.log"; then
        local hit; hit=$(limit_line "$(cat "$out/cli.log")"); hit=${hit:-"limit hit, reset time not in the reply"}
        echo "limit council $task $n" > "$RES/STOP"
        mark "$out/score.json" LIMIT "$hit"
        say "$hit. Council arm, $task run $n, is not scored. The same command resumes after the reset. This script will not switch to a weaker model."
        return 0
      fi
      mark "$out/score.json" ERROR "council polish exited nonzero"
      return 0
    fi
    if ! node "$BENCH/lib/blind.cjs" council "$out/polish.json" "$out/blind.md" 2>"$out/blind.err"; then
      mark "$out/score.json" ERROR "could not build a blind critique ($(tr '\n' ' ' < "$out/blind.err" | cut -c1-200))"
      return 0
    fi
  else
    say "single $task $n ($SINGLE_MODEL)"
    # Same prompt, system note and no-tool adapter as one council critic. Only the model changes.
    if ! with_timeout "$SINGLE_TIMEOUT" env SINGLE_TIMEOUT="$SINGLE_TIMEOUT" node "$BENCH/lib/run-single.cjs" "$spec" "$SINGLE_MODEL" "$out/answer.md" > "$out/cli.log" 2>&1; then
      if limited "$out/cli.log"; then
        local hit; hit=$(limit_line "$(cat "$out/cli.log")"); hit=${hit:-"limit hit, reset time not in the reply"}
        echo "limit single $task $n" > "$RES/STOP"
        mark "$out/score.json" LIMIT "$hit"
        say "$hit. Single arm, $task run $n, is not scored. The same ARMS=single command resumes after the reset. This script will not switch to a weaker model."
        return 0
      fi
      mark "$out/score.json" ERROR "single arm exited nonzero"
      return 0
    fi
    if [ ! -s "$out/answer.md" ]; then mark "$out/score.json" ERROR "single arm returned an empty answer"; return 0; fi
    if ! node "$BENCH/lib/blind.cjs" single "$out/answer.md" "$out/blind.md" 2>"$out/blind.err"; then
      mark "$out/score.json" ERROR "could not build a blind critique"
      return 0
    fi
  fi

  node -e '
    const fs = require("fs");
    const { judgePrompt } = require(process.argv[1]);
    const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    const critique = fs.readFileSync(process.argv[3], "utf8");
    fs.writeFileSync(process.argv[4], judgePrompt(spec, critique));
  ' "$BENCH/lib/judge.cjs" "$BENCH/tasks/$task/flaws.json" "$out/blind.md" "$out/judge.md"

  say "judge $task $arm $n ($JUDGE_MODEL)"
  if ! with_timeout "$JUDGE_TIMEOUT" agy -p "$(cat "$out/judge.md")" --output-format text --print-timeout "${JUDGE_TIMEOUT}s" \
      --disable-slash-commands --mode plan --dangerously-skip-permissions --model "$JUDGE_MODEL" < /dev/null > "$out/judge.txt" 2>"$out/judge.err"; then
    if limited "$out/judge.err"; then
      local hit; hit=$(limit_line "$(cat "$out/judge.err")"); hit=${hit:-"limit hit, reset time not in the reply"}
      echo "limit judge $arm $task $n" > "$RES/STOP"
      mark "$out/score.json" LIMIT "$hit"
      say "$hit. Judge for $arm $task run $n. That run is not scored. The same command resumes after the reset."
      return 0
    fi
    if grep -qiE "$SIGNIN_RE" "$out/judge.err"; then
      echo "signin judge $arm $task $n" > "$RES/STOP"
      mark "$out/score.json" ERROR "judge asked for a sign-in"
      say "Antigravity wants a sign-in ($arm $task run $n). That run is not scored. Run \`agy\` in a terminal, sign in, then rerun."
      return 0
    fi
    mark "$out/score.json" ERROR "primary judge failed"
    return 0
  fi
  node "$BENCH/lib/judge.cjs" "$BENCH/tasks/$task/flaws.json" "$out/blind.md" "$out/judge.txt" "$out/score.json"

  if [ "$CROSSCHECK" = 1 ]; then
    say "second judge $task $arm $n"
    if with_timeout "$JUDGE_TIMEOUT" grok --prompt-file "$out/judge.md" --tools none --deny '*' --max-turns 8 --output-format plain > "$out/cross.txt" 2>"$out/cross.err"; then
      node "$BENCH/lib/judge.cjs" "$BENCH/tasks/$task/flaws.json" "$out/blind.md" "$out/cross.txt" "$out/cross.json"
    else
      mark "$out/cross.json" ERROR "second judge failed"
    fi
  fi
}

node -e '
  const tasks = process.argv[1].split(/\s+/);
  const council = Number(process.argv[2]);
  const single = Number(process.argv[3]);
  const arms = new Set(process.argv[4].split(/\s+/));
  const max = Math.max(arms.has("council") ? council : 0, arms.has("single") ? single : 0);
  for (let n = 1; n <= max; n++) for (const t of tasks) {
    if (arms.has("council") && n <= council) console.log(t + " council " + n);
    if (arms.has("single") && n <= single) console.log(t + " single " + n);
  }
' "$TASKS" "$RUNS_COUNCIL" "$RUNS_SINGLE" "$ARMS" > "$RES/schedule.txt"
say "Schedule: $ARMS ($(wc -l < "$RES/schedule.txt" | tr -d " ") runs). One command runs every arm listed."

trap 'echo; echo "Stopped. The same command resumes."; kill $(jobs -p) 2>/dev/null; rm -rf "$LOCK"; exit 130' INT TERM

while read -r task arm n; do
  [ -f "$RES/STOP" ] && break
  run_one "$task" "$arm" "$n" < /dev/null &
  sleep 2
  while [ "$(jobs -rp | wc -l | tr -d " ")" -ge "$PARALLEL" ]; do sleep 5; done
done < "$RES/schedule.txt"
wait

echo
if node "$BENCH/lib/summarize.cjs" "$RES" "$ROOT/summary.md"; then
  echo "Summary: $ROOT/summary.md"
  echo "No numbers in that file were written by hand."
else
  echo "summary.md was not written. Both arms have to finish first. Completed runs are kept; the same command resumes."
fi
if [ -f "$RES/STOP" ]; then echo "Stopped early on a usage limit. The same command resumes after the reset."; fi
