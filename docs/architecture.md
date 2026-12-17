# Architecture

Open Council is a command-line harness. It does not host a model. Each seat is a CLI already on the machine (Claude Code, Antigravity, Grok), or one OpenRouter key. The harness checks the model, sends the prompt, keeps the raw output, and writes a report. This page is the part of that harness the idea-approval benchmark depends on. The product commands are in the repository README.

## Idea-approval pool

`benchmarks/idea-approval-2026-12/run.sh` grades the pre-registered ideas. Two pools run at once: council runs, and rejudges of copied reports. `lib/pools.sh` is bash 3.2, with job control left off, because `set -m` on macOS does not put those children in their own process group.

Each worker is a background subshell. When it exits, an `EXIT` trap writes the exit code to a status file named by a counter, not by the pid. The parent reaps finished workers as it goes, and again at the end. `wait` is only how the child is reaped. Its return code is not the worker's result. macOS pids wrap at 99999. Bash deletes a saved exit status when a new child is given that same pid (`bgp_delete` in `jobs.c`), and a late `wait` then returns 127.

A non-zero status file is a crashed worker. The harness marks that run invalid and stops the directory, so a later launch cannot resume over a hole. It does not do that when the run already has an OK `score.json`, a non-empty `report.json`, an OK `judge.json`, and a `cross.json` that is OK or `NOT_CROSS_JUDGED`. Those files are the run. A wrong wait must not replace them.

`rescore.sh` rebuilds `score.json` from the saved `report.json`, the idea's `gold.json`, and `urls.json` by calling `lib/score.cjs`. It does not call a model. It does not delete `INVALID.txt`.

Scores and judge grades are unchanged by this control path. The verdict rule, the gold files, and the pinned models stay where the benchmark registered them.

## Spec-ambiguity council direct

`benchmarks/spec-ambiguity-2026-12/run.sh` is the Week 1 comparison of plan disagreement, one model sampled three times, and one direct ambiguity list. `run-council-direct.sh` adds setup (d) without calling those three again. It reads their `score.json` files from `~/oc-spec-ambiguity/results`. A missing file stays missing.

Each of `opus`, `gemini-4-neon-high`, and `grok-4.7` is sent the direct prompt already used by setup (c), through the same no-tool adapter path. The three lists are unioned in code: whitespace is collapsed, the comparison is case-sensitive, and the first copy wins, in the order opus, Gemini, Grok. The merged list and each solo list are judged with the same judge prompt and the same gold. Opus is skipped when the saved setup (c) `prompt.md` bytes, provider, and model match the call (d) would make.

The (d) gate compares the merged list with setup (c) only. It does not replace the Week 1 gate, and it does not rewrite gold or the judge prompt.
