# Audit log

Append-only. Each entry records a change to this repository's harness or docs that an operator asked for.

## 2026-12-16 — Idea-approval pool no longer trusts a late wait

- What changed: `benchmarks/idea-approval-2026-12/lib/pools.sh` writes each worker's exit status when the worker exits and does not use a late `wait` as that status. `run.sh` does not replace an OK `score.json` when that run's `report.json` and both judge files are already OK. `rescore.sh` rebuilds `score.json` from the saved report, gold file, and `urls.json`.
- Why: A finished 86-run macOS benchmark had every report and both judge files, then the harness marked 61 scores INVALID in one burst because `wait` on an old pid returned failure after the pid was reused.
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/95
- How verified: `node --test test/benchmark-idea-approval.test.cjs` (23 passing). The late-wait test overrides `wait` to return 127 and expects exit 0; that assertion failed on the old pool (exit 127) and passes after the change. A pre-seeded OK run is not overwritten when the worker then exits 1. No live benchmark was started.
- Secrets / infra touched: none.

## 2026-12-16 — Idea verdicts follow cited go criteria

- **What:** Idea verdicts now follow criteria C0–C7. `decideGoCriteria` sets go, conditional, or no-go. The vet prompt tells seats to score those criteria, to cite pages, and to mark UNKNOWN rather than guess. Exact-same competitors with no cited differentiator are conditional, and the conditional says what would make it a go. The idea-approval harness (`benchmarks/idea-approval-2026-12`) uses the same function. Gold files were not changed. Seat pins stay `opus`, `gemini-4-neon-high`, and `grok-4.7`.
- **Why:** The December 16, 2026 benchmark never said go and missed all five go and conditional ideas. Listing competitors was being treated as a closed market.
- **Requested by:** Ashkan via Grok Bot.
- **PR:** https://github.com/goshtasb/OpenCouncil/pull/96
- **Verified:** `npm test` (scripted seats, fixtures, and mocks). No idea-approval benchmark run. No paid model API calls.
- **Secrets / infra:** none. No credentials, hosting, or workflow permissions were changed.
