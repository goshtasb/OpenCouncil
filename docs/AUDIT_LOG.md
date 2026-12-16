# Audit log

## 2026-12-16

- **What:** Idea verdicts now follow criteria C0–C7. `decideGoCriteria` sets go, conditional, or no-go. The vet prompt tells seats to score those criteria, to cite pages, and to mark UNKNOWN rather than guess. Exact-same competitors with no cited differentiator are conditional, and the conditional says what would make it a go. The idea-approval harness (`benchmarks/idea-approval-2026-12`) uses the same function. Gold files were not changed. Seat pins stay `opus`, `gemini-4-neon-high`, and `grok-4.7`.
- **Why:** The December 16, 2026 benchmark never said go and missed all five go and conditional ideas. Listing competitors was being treated as a closed market.
- **Requested by:** Ashkan via Grok Bot.
- **PR:** https://github.com/goshtasb/OpenCouncil/pull/96
- **Verified:** `npm test` (scripted seats, fixtures, and mocks). No idea-approval benchmark run. No paid model API calls.
- **Secrets / infra:** none. No credentials, hosting, or workflow permissions were changed.
