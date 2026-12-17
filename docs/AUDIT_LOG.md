# Audit log

## 2026-12-16

- **What:** Added the Week 1 spec-ambiguity benchmark: a 30-issue labeled set, a resumable three-setup runner, scoring, and the 10 point gate. No model results.
- **Why:** The `council spec` idea is conditional on cross-vendor disagreement beating one model sampled three times. The labels, the arms, and the gate had to be fixed before any Mac run.
- **Requested by:** Ashkan via Grok Bot.
- **PR:** pending the pull request URL; this line is updated when the PR is opened.
- **Verification:** `npm test`, including `test/benchmark-spec-ambiguity.test.cjs` with scripted CLIs only. Each issue URL and each gold comment was fetched again with `gh api` and recorded in `benchmarks/spec-ambiguity-2026-12/selection/verified.json`.
- **Secrets / APIs:** Public GitHub issues through the environment's `gh` login. No model API key. No model call. No secret written into the tree.
