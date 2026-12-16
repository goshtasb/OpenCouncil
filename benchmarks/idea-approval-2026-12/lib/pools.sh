# Two background pools that start together. Bash 3.2 safe (macOS /bin/bash):
# no arrays, no wait -n, no job control. The caller must not `set -m`.
# On macOS, `set -m` makes bash print "child setpgid (pid to pid): Operation not permitted"
# and the new process group is not reliably assigned. Pids are tracked in files instead.
#
# A worker's exit status is written when that worker exits. A later `wait` is only
# how the shell reaps the child. macOS reuses pids (the space wraps at 99999), and
# bash drops the saved status when a new child is given that pid (jobs.c bgp_delete).
# `wait` then returns 127, "not a child of this shell", or another process's code.
#
# run_two_pools LIST_A LIST_B PARALLEL_A PARALLEL_B WORKER PIDFILE_A PIDFILE_B
# Each list is a file of lines. WORKER is a shell function: worker <pool> <line words...>
# pool is "council" for LIST_A and "rejudge" for LIST_B.
# Both pools are filled before the function waits, so the first council job starts
# while rejudge jobs are still running.

count_live() {
  local file=${1:-} n=0 pid slot
  [ -n "$file" ] && [ -f "$file" ] || { echo 0; return 0; }
  while read -r pid slot; do
    [ -n "${pid:-}" ] || continue
    # Empty status file: the worker has not exited. A reused pid is not "live".
    if [ -n "$slot" ] && [ -f "$file.d/$slot" ] && [ ! -s "$file.d/$slot" ]; then
      n=$((n + 1))
    fi
  done < "$file"
  echo "$n"
}

kill_tree() {
  local pid=${1:-} kid
  [ -n "$pid" ] || return 0
  # shellcheck disable=SC2046
  for kid in $(ps -ax -o pid=,ppid= 2>/dev/null | awk -v p="$pid" '$2 == p { print $1 }'); do
    kill_tree "$kid"
  done
  kill "$pid" 2>/dev/null || true
}

kill_pidfile() {
  local file=${1:-} pid slot
  [ -n "$file" ] && [ -f "$file" ] || return 0
  while read -r pid slot; do
    [ -n "${pid:-}" ] || continue
    # Only a worker that has not recorded an exit. A finished pid may have been reused.
    if [ -n "$slot" ] && [ -f "$file.d/$slot" ] && [ ! -s "$file.d/$slot" ]; then
      kill_tree "$pid"
    fi
  done < "$file"
}

# Reap workers that have already recorded an exit, so their pids are not still
# in the shell's table when a later process reuses them.
reap_finished() {
  local file=${1:-} pid slot kept
  [ -n "$file" ] && [ -f "$file" ] || return 0
  kept="$file.live"
  : > "$kept"
  while read -r pid slot; do
    [ -n "${pid:-}" ] || continue
    if [ -n "$slot" ] && [ -s "$file.d/$slot" ]; then
      wait "$pid" 2>/dev/null || true
    else
      printf '%s %s\n' "$pid" "$slot" >> "$kept"
    fi
  done < "$file"
  mv "$kept" "$file"
}

read_exit_status() {
  local file=${1:-} status
  status=""
  if [ -n "$file" ] && [ -f "$file" ]; then
    status=$(tr -cd '0-9' < "$file" 2>/dev/null || true)
  fi
  case "${status:-}" in
    ''|*[!0-9]*) printf '%s\n' 1 ;;
    *) printf '%s\n' "$status" ;;
  esac
}

# Failures come from the status file, not from `wait`. A missing status is a crash
# (the worker died before the exit trap could write). `wait` still runs so the
# child is reaped; its code is ignored.
collect_failures() {
  local jobs=${1:-} fail=${2:-} base pid slot line status rc=0
  [ -n "$jobs" ] && [ -f "$jobs" ] || return 0
  base=${jobs%.jobs}
  while read -r pid slot line; do
    [ -n "${pid:-}" ] || continue
    wait "$pid" 2>/dev/null || true
    status=$(read_exit_status "$base.d/$slot")
    if [ "$status" -ne 0 ]; then
      [ -n "$fail" ] && [ -n "$line" ] && printf '%s\n' "$line" >> "$fail"
      rc=$status
    fi
  done < "$jobs"
  return "$rc"
}

# pidfile pool worker-name words...
# The background subshell writes its exit code to pidfile.d/<slot> on EXIT,
# including when the worker calls `exit`.
start_worker() {
  local pidfile=${1:-} pool=${2:-} worker=${3:-} slot status pid
  shift 3 || return 1
  [ -n "$pidfile" ] && [ -n "$pool" ] && [ -n "$worker" ] || return 1
  START_N=$(( ${START_N:-0} + 1 ))
  slot=$START_N
  status="$pidfile.d/$slot"
  : > "$status"
  (
    trap 'rc=$?; printf "%s\n" "$rc" > "$status"' EXIT
    "$worker" "$pool" "$@"
  ) < /dev/null &
  pid=$!
  printf '%s %s\n' "$pid" "$slot" >> "$pidfile"
  printf '%s %s %s\n' "$pid" "$slot" "$*" >> "$pidfile.jobs"
}

run_two_pools() {
  local clist=${1:-} rlist=${2:-} cpar=${3:-} rpar=${4:-} worker=${5:-} cpid=${6:-} rpid=${7:-}
  local ci=1 ri=1 ccount=0 rcount=0 cline rline rc=0 rc2=0
  if [ -z "$clist" ] || [ -z "$rlist" ] || [ -z "$cpar" ] || [ -z "$rpar" ] || [ -z "$worker" ] || [ -z "$cpid" ] || [ -z "$rpid" ]; then
    echo "run_two_pools needs both lists, both pool sizes, both pid files, and a worker." >&2
    return 1
  fi
  START_N=0
  : > "$cpid"
  : > "$rpid"
  : > "$cpid.jobs"
  : > "$rpid.jobs"
  : > "$cpid.fail"
  : > "$rpid.fail"
  rm -rf "$cpid.d" "$rpid.d"
  mkdir -p "$cpid.d" "$rpid.d"
  [ -f "$clist" ] || : > "$clist"
  [ -f "$rlist" ] || : > "$rlist"
  ccount=$(wc -l < "$clist" | tr -d ' ')
  rcount=$(wc -l < "$rlist" | tr -d ' ')
  [ -n "$ccount" ] || ccount=0
  [ -n "$rcount" ] || rcount=0
  while true; do
    if [ -n "${RES:-}" ] && [ -f "$RES/STOP" ]; then
      ci=$((ccount + 1))
      ri=$((rcount + 1))
    fi
    reap_finished "$cpid"
    reap_finished "$rpid"
    while [ "$ci" -le "$ccount" ] && [ "$(count_live "$cpid")" -lt "$cpar" ]; do
      cline=$(sed -n "${ci}p" "$clist")
      ci=$((ci + 1))
      [ -n "$cline" ] || continue
      # shellcheck disable=SC2086
      start_worker "$cpid" council "$worker" $cline
    done
    while [ "$ri" -le "$rcount" ] && [ "$(count_live "$rpid")" -lt "$rpar" ]; do
      rline=$(sed -n "${ri}p" "$rlist")
      ri=$((ri + 1))
      [ -n "$rline" ] || continue
      # shellcheck disable=SC2086
      start_worker "$rpid" rejudge "$worker" $rline
    done
    if [ "$ci" -gt "$ccount" ] && [ "$ri" -gt "$rcount" ]; then
      collect_failures "$cpid.jobs" "$cpid.fail" || rc=$?
      collect_failures "$rpid.jobs" "$rpid.fail" || rc2=$?
      rm -rf "$cpid.d" "$rpid.d"
      if [ "$rc" -eq 0 ]; then rc=$rc2; fi
      return "$rc"
    fi
    sleep 0.2
  done
}

# A run the harness already graded. Replacing its score.json, or marking the
# directory invalid, would throw away a finished result.
run_is_complete() {
  local out=${1:-}
  [ -n "$out" ] || return 1
  [ -s "$out/report.json" ] || return 1
  [ -s "$out/score.json" ] || return 1
  [ -s "$out/judge.json" ] || return 1
  [ -s "$out/cross.json" ] || return 1
  grep -q '"status"[[:space:]]*:[[:space:]]*"OK"' "$out/score.json" || return 1
  grep -q '"status"[[:space:]]*:[[:space:]]*"OK"' "$out/judge.json" || return 1
  if grep -q '"status"[[:space:]]*:[[:space:]]*"OK"' "$out/cross.json"; then
    return 0
  fi
  grep -q '"status"[[:space:]]*:[[:space:]]*"NOT_CROSS_JUDGED"' "$out/cross.json"
}
