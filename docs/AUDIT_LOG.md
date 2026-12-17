# Audit log

Append-only. Each entry records a change to this repository's harness or docs that an operator asked for.

## 2026-12-16 — Idea-approval pool no longer trusts a late wait

- What changed: `benchmarks/idea-approval-2026-12/lib/pools.sh` writes each worker's exit status when the worker exits and does not use a late `wait` as that status. `run.sh` does not replace an OK `score.json` when that run's `report.json` and both judge files are already OK. `rescore.sh` rebuilds `score.json` from the saved report, gold file, and `urls.json`.
- Why: A finished 86-run macOS benchmark had every report and both judge files, then the harness marked 61 scores INVALID in one burst because `wait` on an old pid returned failure after the pid was reused.
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/95
- How verified: `node --test test/benchmark-idea-approval.test.cjs` (23 passing). The late-wait test overrides `wait` to return 127 and expects exit 0; that assertion failed on the old pool (exit 127) and passes after the change. A pre-seeded OK run is not overwritten when the worker then exits 1. No live benchmark was started.
- Secrets / infra touched: none.

## 2026-12-16 — Spec-ambiguity Week 1 benchmark

- What changed: Added the Week 1 spec-ambiguity benchmark: a 30-issue labeled set, a resumable three-setup runner, scoring, and the 10 point gate. No model results.
- Why: The `council spec` idea is conditional on cross-vendor disagreement beating one model sampled three times. The labels, the arms, and the gate had to be fixed before any Mac run.
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/97
- How verified: `npm test`, including `test/benchmark-spec-ambiguity.test.cjs` with scripted CLIs only. Each issue URL and each gold comment was fetched again with `gh api` and recorded in `benchmarks/spec-ambiguity-2026-12/selection/verified.json`.
- Secrets / infra touched: Public GitHub issues through the environment's `gh` login. No model API key. No model call. No secret written into the tree.
