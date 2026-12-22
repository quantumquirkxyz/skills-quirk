# Phase 4 QSLP latency optimization plan

Based on `docs/reports/phase3-test-latency.md`.

## Targeted recommendations

- `qslp-planning.test.mjs`: retain the miniature canonical bundle, but reuse its read-only copied fixture and reset only campaign artifacts/policy between cases; profile repeated CLI subprocess work before changing it.
- `qslp-e2e.test.mjs`: reuse the copied bundle and isolated policy root, reset campaign state per case, and preserve the full end-to-end campaign assertion as the representative scale smoke test.
- `qslp-waves-789.test.mjs`: reuse the copied source fixture and campaign setup, isolate mutable artifacts per test, and avoid rebuilding the 273-skill source tree.
- `qslp-operational-conformance.test.mjs`: profile adapter method waits and use deterministic async barriers/injectable timing rather than real sleeps, without changing conformance assertions.
- `cli-legacy-adoption.test.mjs`: reuse immutable source fixture data while resetting each temporary target's managed state; avoid redundant full bundle copies where the CLI contract permits it.

Across all files, preserve every test and assertion, retain at least one full-bundle end-to-end scale check, and compare both individual and aggregate gate timings before/after.
