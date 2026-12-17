# Architecture

Open Council is a command-line harness. It does not host a model. Each seat is a CLI already on the machine (Claude Code, Antigravity, Grok), or one OpenRouter key. The harness checks the model, sends the prompt, keeps the raw output, and writes a report. This page is the part of that harness the idea-approval benchmark depends on. The product commands are in the repository README.

## Idea-approval pool

`benchmarks/idea-approval-2026-12/run.sh` grades the pre-registered ideas. Two pools run at once: council runs, and rejudges of copied reports. `lib/pools.sh` is bash 3.2, with job control left off, because `set -m` on macOS does not put those children in their own process group.

Each worker is a background subshell. When it exits, an `EXIT` trap writes the exit code to a status file named by a counter, not by the pid. The parent reaps finished workers as it goes, and again at the end. `wait` is only how the child is reaped. Its return code is not the worker's result. macOS pids wrap at 99999. Bash deletes a saved exit status when a new child is given that same pid (`bgp_delete` in `jobs.c`), and a late `wait` then returns 127.

A non-zero status file is a crashed worker. The harness marks that run invalid and stops the directory, so a later launch cannot resume over a hole. It does not do that when the run already has an OK `score.json`, a non-empty `report.json`, an OK `judge.json`, and a `cross.json` that is OK or `NOT_CROSS_JUDGED`. Those files are the run. A wrong wait must not replace them.

`rescore.sh` rebuilds `score.json` from the saved `report.json`, the idea's `gold.json`, and `urls.json` by calling `lib/score.cjs`. It does not call a model. It does not delete `INVALID.txt`.

Scores and judge grades are unchanged by this control path. The verdict rule, the gold files, and the pinned models stay where the benchmark registered them.

## Vet split arms

`benchmarks/vet-split-ab/run.sh` grades the same twelve ideas with `split`, `split-opus`, `single-go`, and the existing `single` arm. It uses the same pool. A finished run is an OK `score.json` and a non-empty `report.json`. There is no separate cross-judge file, so a missing `judge.json` is not unfinished. An OK score is still not replaced when the worker's recorded exit status is non-zero. A crash writes `results/STOP` for that launch. The next launch removes that file after prepare, so deleting `INVALID.txt` is enough to rerun the unfinished rep.

The specialist prompts and the C0–C7 rubric live in that benchmark. `council vet` still gives every seat the same research brief and still merges three verdicts. The split arms do not change that command.
