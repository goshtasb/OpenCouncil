# Audit log

Append-only. Each entry records a change to this repository's harness or docs that an operator asked for.

## 2026-12-17 — Vet split harness fixes from QA

- What changed: `benchmarks/vet-split-ab/run.sh` removes `results/STOP` after prepare and before the pools, and it rejects `PARALLEL` unless it is an integer of 1 or more. A specialist packet is accepted only when at least one of that seat's arrays is present, and a cached packet is checked again on resume. The default plan now includes the existing `single` arm (430 model calls). The go-idea gate is the combined correct count on `vet-reminders` and `static-site-cli`, strictly above both `single` and `single-go`, with each idea's count listed for every planned arm.
- Why: QA blocked PR #98 at `6112d8d`. A crashed launch left `STOP`, so deleting `INVALID.txt` and rerunning exited 0 without rerunning the unfinished rep. A specialist object with no evidence arrays was stored as a success and reused. The gate was stricter than the registered combined-count rule, and competitor recall versus `single` was not in the default plan.
- Requested by: Ashkan via Inventor Wiz (QA on PR #98).
- PR: https://github.com/goshtasb/OpenCouncil/pull/98
- How verified: `node --test test/benchmark-vet-split.test.cjs` and `npm test`. The new tests cover the STOP resume, wrong-shape specialist JSON, a bad cache that is redone, and `PARALLEL=0` / `PARALLEL=abc`. No live model was called.
- Secrets / infra touched: none.

## 2026-12-16 — Specialized-role vet A/B harness

- What changed: Added `benchmarks/vet-split-ab` for a specialized-role A/B of `council vet` on `idea-approval-2026-12` (12 ideas, 3 reps). Arms: `split` (Gemini market, Grok demand, Claude fatal-flaw, Claude judge), `split-opus` (the same prompts on Claude), and `single-go` (one Claude call with the C0–C7 rubric). The existing scorer and the idea-approval worker pool are reused. Results are written under `~/oc-vet-split-ab`. `rescore.sh` rebuilds scores and the summary from saved reports. Default `council vet` is unchanged.
- Why: The 16 Dec council and single arms tied at 21 of 36. The hypothesis is that evidence-only specialist seats plus a judge that applies the go criteria and the crowding rule can beat that, and that `split-opus` separates the roles from the vendors. `src/vet/go-criteria.ts` is not on main, so the rubric text is in the new arm prompts only.
- Requested by: Ashkan via Inventor Wiz.
- PR: https://github.com/goshtasb/OpenCouncil/pull/98
- How verified: `node --test test/benchmark-vet-split.test.cjs` and `npm run build && npm test`. `PREFLIGHT_ONLY=1` prints 387 planned model calls and the wall-time band and does not call a model. Stub seats score one idea, a second launch skips the finished run, a non-zero worker status does not replace an OK score, and `rescore.sh` rebuilds `score.json` without deleting `INVALID.txt`. No live model was called.
- Secrets / infra touched: none.

## 2026-12-16 — Idea-approval pool no longer trusts a late wait

- What changed: `benchmarks/idea-approval-2026-12/lib/pools.sh` writes each worker's exit status when the worker exits and does not use a late `wait` as that status. `run.sh` does not replace an OK `score.json` when that run's `report.json` and both judge files are already OK. `rescore.sh` rebuilds `score.json` from the saved report, gold file, and `urls.json`.
- Why: A finished 86-run macOS benchmark had every report and both judge files, then the harness marked 61 scores INVALID in one burst because `wait` on an old pid returned failure after the pid was reused.
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/95
- How verified: `node --test test/benchmark-idea-approval.test.cjs` (23 passing). The late-wait test overrides `wait` to return 127 and expects exit 0; that assertion failed on the old pool (exit 127) and passes after the change. A pre-seeded OK run is not overwritten when the worker then exits 1. No live benchmark was started.
- Secrets / infra touched: none.
