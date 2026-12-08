# Response to Objections

## Objection 1: Upper Bound on `now` Breaks Date Format (NFR-4) and Drops Rollups (Ruling R1)
- **Verdict**: ADOPTED.
- **Analysis**: The Chief Engineer's empirical demonstration is undeniable. Any timestamp in the interval `[Date.UTC(9999, 11, 31, 10), Date.UTC(9999, 11, 31, 23, 59, 59, 999)]` crosses into calendar year 10000 in time zones with positive UTC offsets (up to UTC+14, e.g. `Pacific/Kiritimati` and `Etc/GMT-14`), where `localDay(ts, 'Pacific/Kiritimati')` evaluates to `"10000-01-01"`. This induces two severe system failures:
  1. *Date Format Violation*: Generating day sequences from `"10000-01-01"` emits 5-digit year strings, violating NFR-4's strict `YYYY-MM-DD` specification.
  2. *Lexicographical Data Loss*: Passing `toDay = "10000-01-01"` to `store.usageRollups` causes `src/store.js#L22` (`r.day >= fromDay && r.day <= toDay`) to execute a lexicographical string comparison. In ASCII, `'9' > '1'`, so `'9999-12-31' <= '10000-01-01'` evaluates to `false` (as does any string beginning with `'2'` through `'9'`). Consequently, all valid stored rollups are dropped, reporting `usage: 0` for recorded customer activity. This violates Chief Architect Ruling R1 and Constitution §4 (Verifiable Telemetry).
- **Remedy**:
  - Updated **FR-2 Step 2** to enforce the upper limit `ts < Date.UTC(9999, 11, 31, 10)`. Any value of `ts >= Date.UTC(9999, 11, 31, 10)` MUST reject with `TypeError`. This cutoff represents the exact instant when UTC+14 reaches `10000-01-01T00:00:00.000Z`, ensuring that `today` is at most `'9999-12-31'` across all possible geographic time zones.
  - Updated **NFR-3** to document that the valid domain `Date.UTC(1970, 0, 1) <= ts < Date.UTC(9999, 11, 31, 10)` guarantees that `today` remains a 4-digit ISO calendar date (`YYYY-MM-DD`) and prevents lexicographical comparison failures in `store.usageRollups`.
  - Updated **Test #7** in the Test Plan to assert that:
    1. `now = Date.UTC(9999, 11, 31, 10)` rejects with `TypeError`.
    2. `now = Date.UTC(9999, 11, 31, 9, 59, 59, 999)` with an account configured in `Pacific/Kiritimati` resolves cleanly with the final entry `day === '9999-12-31'`.
  - Updated the Traceability Matrix, Standards & Compliance checklist, Observability & Operability, and Executive Summary to reflect the exact range `[Date.UTC(1970, 0, 1), Date.UTC(9999, 11, 31, 10))`.