# Audit log

Append-only. Each entry records a change to this repository's harness or docs that an operator asked for.

## 2026-12-16 — Specialized-role vet A/B harness

- What changed: Added `benchmarks/vet-split-ab` for a specialized-role A/B of `council vet` on `idea-approval-2026-12` (12 ideas, 3 reps). Arms: `split` (Gemini market, Grok demand, Claude fatal-flaw, Claude judge), `split-opus` (the same prompts on Claude), and `single-go` (one Claude call with the C0–C7 rubric). The existing scorer and the idea-approval worker pool are reused. Results are written under `~/oc-vet-split-ab`. `rescore.sh` rebuilds scores and the summary from saved reports. Default `council vet` is unchanged.
- Why: The 16 Dec council and single arms tied at 21 of 36. The hypothesis is that evidence-only specialist seats plus a judge that applies the go criteria and the crowding rule can beat that, and that `split-opus` separates the roles from the vendors. `src/vet/go-criteria.ts` is not on main, so the rubric text is in the new arm prompts only.
- Requested by: Ashkan via Inventor Wiz.
- PR: opened with this change. The URL is added when the pull request number exists.
- How verified: `node --test test/benchmark-vet-split.test.cjs` and `npm run build && npm test`. `PREFLIGHT_ONLY=1` prints 387 planned model calls and the wall-time band and does not call a model. Stub seats score one idea, a second launch skips the finished run, a non-zero worker status does not replace an OK score, and `rescore.sh` rebuilds `score.json` without deleting `INVALID.txt`. No live model was called.
- Secrets / infra touched: none.

## 2026-12-16 — Idea-approval pool no longer trusts a late wait

- What changed: `benchmarks/idea-approval-2026-12/lib/pools.sh` writes each worker's exit status when the worker exits and does not use a late `wait` as that status. `run.sh` does not replace an OK `score.json` when that run's `report.json` and both judge files are already OK. `rescore.sh` rebuilds `score.json` from the saved report, gold file, and `urls.json`.
- Why: A finished 86-run macOS benchmark had every report and both judge files, then the harness marked 61 scores INVALID in one burst because `wait` on an old pid returned failure after the pid was reused.
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/95
- How verified: `node --test test/benchmark-idea-approval.test.cjs` (23 passing). The late-wait test overrides `wait` to return 127 and expects exit 0; that assertion failed on the old pool (exit 127) and passes after the change. A pre-seeded OK run is not overwritten when the worker then exits 1. No live benchmark was started.
- Secrets / infra touched: none.
