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

## 2026-12-17 — Spec-ambiguity setup (d), council direct

- What changed: Added setup (d). Opus, Gemini, and Grok each answer the existing direct prompt. The lists are unioned in code and judged, and each solo list is judged. Opus is reused when the saved setup (c) inputs are byte-identical. Setups (a), (b), and (c) are not called again.
- Why: The Mac run of the Week 1 gate failed. Setup (a) asked for implementation plans, not the direct ambiguity list, so it was not a fair comparison with (c). Ashkan reported (a) recall 6.7% noise 12.2% (2/49), (b) recall 8.3% noise 11.6% (3/49), (c) recall 31.9% noise 5.1% (14/49).
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/100
- How verified: `node --test test/benchmark-spec-ambiguity-council-direct.test.cjs` with scripted CLIs. The mock run reuses a byte-identical opus call, does not rewrite setup (c), scores the union, and a second launch adds no calls. No model was called.
- Secrets / infra touched: none. The Mac runner reads `~/oc-spec-ambiguity` and does not copy those scores into the tree.

## 2026-12-17 — Council-direct wall time and call ceiling

- What changed: Removed the invented Week 1 duration from the council-direct preflight. Wall time is estimated only from recorded `meta.json` durations, and the output names the file count and the mean seconds per call. With no durations, it says the wall time is unknown and prints the call count only. The ceiling includes Opus list calls that are not reused. The summary says exact-string dedupe keeps differently worded duplicates, and it counts Opus list reuse and Opus judge reuse separately.
- Why: QA blocked pull request 100. 7:18 PM was when the Week 1 run finished, not how long it took, and the wall-time math left out unreused Opus lists.
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/100
- How verified: `node --test test/benchmark-spec-ambiguity-council-direct.test.cjs` with scripted CLIs. No model was called.
- Secrets / infra touched: none.
