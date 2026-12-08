VERDICT: SHIP WITH CHANGES
OPEN OBJECTIONS: 3

**What I checked.** I read every source, test and doc file at `9e07ebf`. `npm test` passes 4/4 in about 47 ms on Node v26.10.0. I also ran in-memory probes with `node -e`, writing no files. All four v3 objections are resolved correctly in v4. I re-verified these line citations and they are accurate: `src/billing.js:7-10`, `src/gateway.js:17,23,26,27`, `src/errors.js:3-11`, `src/renewals.js:9,14,18`, `docs/gateway.md:15-18,20-23`, `test/fake-transport.js:8-15`. The Test 10 sequence works as written once the default `sleep` is correct (one `setImmediate` yield, then `tick(100)`, then await). The whole chain from the timeout rejection to the `setTimeout` registration runs on microtasks.

1. **An async logger breaks the "telemetry never interrupts billing" guarantee (FR-6, Risks row "Telemetry Failure Halting Payment", Test 11).**
   - **Problem:** FR-6 only requires `try { log(event); } catch (_) {}`. That catches errors a logger throws directly. It does not catch an `async` logger whose returned promise rejects.
   - **Verified by probe:** On Node v26.10.0, `try { (async () => { throw new Error('x') })(); } catch {}` did not catch the error. The test runner reported it as a failure, and under Node's default `--unhandled-rejections=throw` it would end the process in the middle of a checkout.
   - **Why it matters:** The checkout logger is out of repo and its sync/async behaviour is unverified (release gate 5). The FR-6 claim "telemetry failures never interrupt retry execution or mask the charge outcome" is therefore false for this case. This breaks Constitution §4 and 02 Coding Practices §5.
   - **Required change:** FR-6 must say the guard also handles a returned promise or thenable, for example `if (r && typeof r.then === 'function') r.then(undefined, () => {})`.
   - **Required test:** Add Test 11b. Use `log = async () => { throw new Error('logger failure') }` with the script `['timeout', 'ok']`. Assert the charge resolves, `t.calls.length === 2`, and no unhandled rejection occurs (the test runner fails the test if one does).
   - **Traceability:** Add a row for FR-6 (Isolation, async).

2. **Test 10 and the renewals timer test cannot catch a default `sleep` that silently uses real time (FR-6, Test 10, `test/renewals.test.js` plan, NFR-1, 02 Coding Practices §6).**
   - **Problem:** Deliverable 2 only says the defaults are "`setTimeout`". If the implementation grabs `setTimeout` once at module load (for example `const { setTimeout: st } = globalThis` or `const delay = setTimeout`), the mock has no effect on it.
   - **Verified by probe:** A reference captured before `t.mock.timers.enable({ apis: ['setTimeout'] })` ignored `tick(100)`. Looking up the global `setTimeout` at call time and using `node:timers/promises` `setTimeout` both obeyed the mock.
   - **Why the tests miss it:** With a captured reference, the real 0–99 ms timer still fires, so the planned `await p` passes. The test sleeps in real time, which is exactly what it was meant to rule out.
   - **Required spec change:** FR-6 must say the default `sleep` resolves `setTimeout` when it is called, not when the module loads.
   - **Required test change:** Both tests should check that the promise has settled after `tick(100)` plus one `setImmediate` yield, before any real time could pass. One way is to set `let settled = false; p.then(() => { settled = true })` and assert `settled === true` before `await p`.

3. **The 700 ms ceiling and the `delayMs` telemetry assume `random()` returns a value in [0, 1). Nothing enforces that (Key Assumption 3, Risks "Thundering Herd", Point 11, FR-6, Constitution §4).**
   - **Problem:** FR-5 only checks that `options.random` is a function, not what it returns. Some examples:
     - `random = () => 5` gives a 500 ms delay at attempt 1.
     - `() => NaN` gives `delayMs: NaN` in telemetry, while Node runs the timer at about 1 ms. The telemetry would then not match what actually ran.
     - `() => -1` gives a negative delay.
   - **Why it matters:** As written, the bound described as "mathematically bounded" is only conditional.
   - **Required change:** FR-6 must clamp the delay: `delayMs = Math.min(cap, Math.max(0, Math.floor(random() * cap)))`, with a non-finite result becoming 0.
   - **Required test:** Add a row and a test. With `random` returning `5`, `-1` and `NaN`, the recorded `sleep` durations and the logged `delayMs` must be within `[0, 100]` at attempt 1.

**Not checked:**
- How the real gateway deduplicates and how it handles a same-key request that is still in flight. These are out of repo, are correctly listed as unverified release gates, and I treat them as unproven.
- The checkout route handler and the dunning job. Neither is in this checkout.
- Whether the `engines` floor of `>=20.11.0` is right for `enable({ apis })`. I relied on my own knowledge of when that option arrived in Node; I did not run Node 20.x.
- CI runner timing for NFR-1. I measured only locally.
- The proposed tests, because they do not exist yet. I validated their mechanics only through the probes above.
- The `.council/` files, apart from the standards provided.