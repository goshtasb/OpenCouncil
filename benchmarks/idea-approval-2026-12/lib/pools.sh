# Two background pools that start together. Bash 3.2 safe (macOS /bin/bash):
# no arrays, no wait -n, no job control. The caller must not `set -m`.
# On macOS, `set -m` makes bash print "child setpgid (pid to pid): Operation not permitted"
# and the new process group is not reliably assigned. Pids are tracked in files instead.
#
# run_two_pools LIST_A LIST_B PARALLEL_A PARALLEL_B WORKER PIDFILE_A PIDFILE_B
# Each list is a file of lines. WORKER is a shell function: worker <pool> <line words...>
# pool is "council" for LIST_A and "rejudge" for LIST_B.
# Both pools are filled before the function waits, so the first council job starts
# while rejudge jobs are still running.

count_live() {
  local file=${1:-} n=0 pid
  [ -n "$file" ] && [ -f "$file" ] || { echo 0; return 0; }
  while read -r pid; do
    [ -n "${pid:-}" ] || continue
    if kill -0 "$pid" 2>/dev/null; then n=$((n + 1)); fi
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
  local file=${1:-} pid
  [ -n "$file" ] && [ -f "$file" ] || return 0
  while read -r pid; do
    [ -n "${pid:-}" ] || continue
    kill_tree "$pid"
  done < "$file"
}

# Wait for every started worker. A non-zero exit (including set -u, which
# kills the worker before it can record anything) is written to the fail file
# as the schedule line, and this function returns that status. `wait` with no
# pid returns 0 even when a child crashed, so each pid is waited on its own.
collect_failures() {
  local jobs=${1:-} fail=${2:-} pid line status rc=0
  [ -n "$jobs" ] && [ -f "$jobs" ] || return 0
  while read -r pid line; do
    [ -n "${pid:-}" ] || continue
    status=0
    wait "$pid" 2>/dev/null || status=$?
    if [ "$status" -ne 0 ]; then
      [ -n "$fail" ] && [ -n "$line" ] && printf '%s\n' "$line" >> "$fail"
      rc=$status
    fi
  done < "$jobs"
  return "$rc"
}

run_two_pools() {
  local clist=${1:-} rlist=${2:-} cpar=${3:-} rpar=${4:-} worker=${5:-} cpid=${6:-} rpid=${7:-}
  local ci=1 ri=1 ccount=0 rcount=0 cline rline rc=0 rc2=0
  if [ -z "$clist" ] || [ -z "$rlist" ] || [ -z "$cpar" ] || [ -z "$rpar" ] || [ -z "$worker" ] || [ -z "$cpid" ] || [ -z "$rpid" ]; then
    echo "run_two_pools needs both lists, both pool sizes, both pid files, and a worker." >&2
    return 1
  fi
  : > "$cpid"
  : > "$rpid"
  : > "$cpid.jobs"
  : > "$rpid.jobs"
  : > "$cpid.fail"
  : > "$rpid.fail"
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
    while [ "$ci" -le "$ccount" ] && [ "$(count_live "$cpid")" -lt "$cpar" ]; do
      cline=$(sed -n "${ci}p" "$clist")
      ci=$((ci + 1))
      [ -n "$cline" ] || continue
      # shellcheck disable=SC2086
      "$worker" council $cline < /dev/null &
      echo "$! $cline" >> "$cpid.jobs"
      echo $! >> "$cpid"
    done
    while [ "$ri" -le "$rcount" ] && [ "$(count_live "$rpid")" -lt "$rpar" ]; do
      rline=$(sed -n "${ri}p" "$rlist")
      ri=$((ri + 1))
      [ -n "$rline" ] || continue
      # shellcheck disable=SC2086
      "$worker" rejudge $rline < /dev/null &
      echo "$! $rline" >> "$rpid.jobs"
      echo $! >> "$rpid"
    done
    if [ "$ci" -gt "$ccount" ] && [ "$ri" -gt "$rcount" ]; then
      collect_failures "$cpid.jobs" "$cpid.fail" || rc=$?
      collect_failures "$rpid.jobs" "$rpid.fail" || rc2=$?
      if [ "$rc" -eq 0 ]; then rc=$rc2; fi
      return "$rc"
    fi
    sleep 0.2
  done
}
