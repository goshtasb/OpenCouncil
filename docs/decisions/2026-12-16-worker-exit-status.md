# Record a worker's exit status when it exits

Date: 2026-12-16

## Context

A 3-run idea-approval benchmark on macOS (2026-12-16, 06:54–14:54 PT) finished all 86 runs. Every run had `report.json` and both judge files, and `summary.md` showed seats 43/43 and 43/43. In the same second the harness then replaced 61 `score.json` files with `{"status":"INVALID","error":"harness crashed before this run finished"}` and wrote `results/INVALID.txt`. The 25 files it left alone were the latest runs, including every dental-eligibility and startup-cards case.

`lib/pools.sh` saved each worker pid and called `wait` only after every job had been launched, which on that run was hours after the early workers had exited. `run.sh` treated any non-zero `wait` as a crash and overwrote `score.json`.

## Options

1. Keep the late `wait`. Bash's own `jobs.c` deletes a saved status when a new child reuses that pid (`bgp_delete`), and `wait` then returns 127. macOS pids wrap at 99999, and this harness forks a `count_live` subshell every 0.2s for the whole run, so early pids are reused before the final `wait`.
2. Reap with `wait` on the poll loop, and still trust that code. The status can already be gone by the next poll, because any new child with the reused pid drops it.
3. Write the exit code to a status file when the worker exits, reap only to collect the zombie, and refuse to replace a finished OK score when the report and both judge files are already OK.

## Decision

Option 3.

## Why

The status file is written before the worker process exits, so it does not depend on the pid still belonging to that worker. Reaping on the poll loop keeps zombies from holding pids, and it is not the source of truth. The overwrite guard covers a non-zero status, or a missing status file, after the run has already saved an OK score, a report, and both judges. A worker that exits non-zero before those files exist is still invalid, which is the crash the harness was built to stop.

`rescore.sh` calls the existing `lib/score.cjs` so a directory like that bench can get `score.json` back from the saved report, gold, and `urls.json` without another model run. It does not change verdict rules or delete `INVALID.txt`.
