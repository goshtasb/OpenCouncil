The v8 blockers were ruling text, NFR-4/Invariant 2, and three missing tests. I'll check those rewrites against the cited sources and the rest of the rulings text before walking the checklist.POINT 9: N/A — Headless library with no UI, focus order, or user-facing strings.
POINT 11: N/A — No new I/O, query, cache, or bundle; `userUses` growth stays the single-document model already fixed by R1.
POINT 12: N/A — No model, prompt, or tool-using component.
VERDICT: SIGN-OFF
SUMMARY: v9 leaves one checkable rule set: rulings use the PRD’s comparisons and snake_case reasons, NFR-4 and Invariant 2 match FR-2 and FR-7, and the guest-redeem, null-expiry preview, and invalid_now-before-max_uses tests are specified and traced.