# Response to Objections

## Objection 1: Single Source of Truth for Coupon Key & FR-2 Normalization Test
- **Objection Assessment**: Concur. Deriving the storage key template string in two separate locations (`src/coupons.js:10` and `redeemCoupon`) violates Constitution Law 1 (Single Source of Truth) and Ruling R1 ("the same key getCoupon uses"). If normalization logic changes in the future (e.g. Unicode NFKC normalization), independent implementations could diverge, resulting in silent desynchronization where `previewCoupon` reads one key while `redeemCoupon` updates another. Furthermore, FR-2's normalization requirement lacked an automated regression test.
- **Action Taken**:
  1. Mandated an unexported pure helper `couponKey(code)` in `src/coupons.js` returning `` `coupon:${String(code).trim().toUpperCase()}` ``.
  2. Mandated that both `getCoupon` and `redeemCoupon` invoke `couponKey(code)` as the authoritative single source of truth for KV key formatting.
  3. Added the explicit unit test `redeemCoupon: normalizes padded lowercase code to the getCoupon key` in Test Plan §5, executing `redeemCoupon(kv, '  welcome10  ', 'usr_1', NOW)` and asserting that `(await getCoupon(kv, 'WELCOME10')).uses === 1413`.
  4. Updated FR-2 and the Traceability Matrix to map FR-2 to both the non-string/whitespace rejection test and the key normalization test.

## Objection 2: Factual Status Reporting in Executive Summary
- **Objection Assessment**: Concur. Asserting that the document "achieves unanimous agreement between the Council Lead and Chief Engineer" prior to the Chief Engineer's formal sign-off violates Constitution Law 4 (Verifiable Telemetry, by analogy) and Engineering Standard 03 Documentation §6 ("never left to mislead"). The document must reflect verified reality at each stage of council review.
- **Action Taken**: Replaced the premature agreement claim in Executive Summary §"Current Status & Council Pathway" with neutral status reporting: *"Submitted for Chief Engineer Round 6 verification and Chief Architect audit; only upon unanimous sign-off with zero outstanding objections will the deliverable be submitted to the Human Operator for final execution approval."*