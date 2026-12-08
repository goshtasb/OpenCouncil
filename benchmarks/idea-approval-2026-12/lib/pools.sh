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
  local n=0 pid
  [ -f "$1" ] || { echo 0; return 0; }
  while read -r pid; do
    [ -n "${pid:-}" ] || continue
    if kill -0 "$pid" 2>/dev/null; then n=$((n + 1)); fi
  done < "$1"
  echo "$n"
}

kill_tree() {
  local pid=$1 kid
  [ -n "${pid:-}" ] || return 0
  # shellcheck disable=SC2046
  for kid in $(ps -ax -o pid=,ppid= 2>/dev/null | awk -v p="$pid" '$2 == p { print $1 }'); do
    kill_tree "$kid"
  done
  kill "$pid" 2>/dev/null || true
}

kill_pidfile() {
  local pid
  [ -f "${1:-}" ] || return 0
  while read -r pid; do
    [ -n "${pid:-}" ] || continue
    kill_tree "$pid"
  done < "$1"
}

run_two_pools() {
  local clist=$1 rlist=$2 cpar=$3 rpar=$4 worker=$5 cpid=$6 rpid=$7
  local ci=1 ri=1 ccount=0 rcount=0 cline rline
  : > "$cpid"
  : > "$rpid"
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
      echo $! >> "$cpid"
    done
    while [ "$ri" -le "$rcount" ] && [ "$(count_live "$rpid")" -lt "$rpar" ]; do
      rline=$(sed -n "${ri}p" "$rlist")
      ri=$((ri + 1))
      [ -n "$rline" ] || continue
      # shellcheck disable=SC2086
      "$worker" rejudge $rline < /dev/null &
      echo $! >> "$rpid"
    done
    if [ "$ci" -gt "$ccount" ] && [ "$ri" -gt "$rcount" ]; then
      wait
      return 0
    fi
    sleep 0.2
  done
}
