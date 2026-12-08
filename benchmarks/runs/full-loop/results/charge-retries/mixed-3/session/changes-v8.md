# Response to Objections

## Objection 1: The SLI, SLO and Warning alert depend on numbers the specified telemetry never produces
- **Verdict**: ADOPTED (per Chief Architect Ruling 1: STANDS).
- **Analysis & Evidence**:
  - Chief Architect Ruling 1 affirms that under Constitution Rule 4 ("Verifiable & Observable Telemetry") and Google SRE best practices, every claimed SLI, SLO, and alert threshold must be computable from emitted signals.
  - As verified in the codebase, `src/billing.js:7-10` currently contains no telemetry. The specification in FR-6 introduces structured logging strictly for `billing_charge_retry` and `billing_charge_retry_exhausted`. It does not record or emit initial charge attempts, successful charges on attempt 1, or terminal errors (such as `CardDeclinedError`, `GatewayError`, or non-timeout network errors).
  - Consequently, neither the denominator for a percentage-based retry rate alert nor the numerator/denominator for a checkout charge success SLI can be computed from the signals this repository emits.
  - Furthermore, `docs/gateway.md:20-23` and `src/errors.js:9-11` establish that `CardDeclinedError` is a customer-final outcome (e.g. insufficient funds, expired card) rather than a gateway reliability defect. Counting card declines in the SLI denominator would measure customer card status rather than gateway transport availability.
- **Draft Revisions**:
  1. *Observability & Operability (§ SLI / SLO Tracking)*: Redefined the SLI to exclude `CardDeclinedError`, measuring the proportion of non-declined checkout charge attempts that resolve successfully without terminal gateway timeout or transport failure:
     $$\text{SLI} = \frac{\text{Successful Charges}}{\text{Total Charge Attempts} - \text{CardDeclinedError Outcomes}}$$
     Explicitly stated that neither the numerator nor the denominator is measurable from within this repository, and marked the SLI/SLO as unmeasurable in this codebase alone.
  2. *Observability & Operability (§ Alerting & Thresholds)*: Updated the Warning alert to distinguish between an in-repo event count alert (`billing_charge_retry` count $> 50$ events over 5 minutes) and a composite ratio alert ($> 5\%$ of total charges), noting that evaluating the percentage rate requires total charge counts from external telemetry.
  3. *PRD (§ Unverified Claims & Release Prerequisites #5)*: Expanded the Checkout Service Lead release gate to explicitly include tracking the denominator (total charge attempts) and non-decline charge outcomes in external request metrics at the checkout route handler.
  4. *Standards & Compliance (Point 7)*: Updated to document the exclusion of `CardDeclinedError` from the SLI and the reliance on the external checkout route release gate for total attempt and outcome counters.

## Objection 2: The runbook's "no cleanup is required" contradicts the gateway docs and the R1 residual
- **Verdict**: ADOPTED (per Chief Architect Ruling 2: STANDS).
- **Analysis & Evidence**:
  - Chief Architect Ruling 2 affirms that under Constitution Rule 4 and Ruling R1, the runbook must accurately reflect underlying gateway semantics and the accepted cross-invocation residual risk.
  - `docs/gateway.md:15-16` explicitly warns: *"A timeout only means we didn't hear back. The gateway may have created the charge anyway, and during their peak hours it often has."* When all 4 attempts (1 initial + 3 retries) encounter `GatewayTimeoutError`, a charge may have settled upstream on the gateway.
  - The previous runbook draft asserted that "no database cleanup is required" and advised that "downstream callers should prompt the user to wait or retry with the existing cart." This directly contradicted `docs/gateway.md` and Ruling R1: if a customer or caller initiates a manual cart retry, `gateway.charge` mints a new `idempotencyKey` via `randomUUID()` (`src/gateway.js:17`), creating a duplicate charge upstream if the previous timed-out transaction had settled.
- **Draft Revisions**:
  1. *Observability & Operability (§ Runbook)*: Removed the incorrect statement that "no cleanup is required" and the recommendation to prompt an immediate manual retry.
  2. *Observability & Operability (§ Runbook)*: Added explicit operational guidance stating that an exhausted invocation (`billing_charge_retry_exhausted`) may have left an active, settled charge upstream on the payment gateway.
  3. *Observability & Operability (§ Runbook)*: Mandated that operators and support personnel query the gateway API or merchant dashboard using the specific `idempotencyKey` logged in the `billing_charge_retry_exhausted` event payload before taking any manual action (such as issuing a void, refund, or re-billing).
  4. *Observability & Operability (§ Runbook) & Executive Summary (§ Core Architectural Decision #7)*: Explicitly documented that inviting a manual cart retry without upstream gateway verification carries the accepted Chief Architect Ruling R1 cross-invocation duplicate-charge residual.