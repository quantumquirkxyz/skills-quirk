# Phase 4 QSLP latency results

Measured on the Phase 4 branch from `origin/main` `861422be` with
`node --test --test-force-exit` for targeted files. Phase 3 values are the
baseline recorded in `docs/reports/phase3-test-latency.md`.

| Test file | Phase 3 baseline | Phase 4 result | Exit |
|---|---:|---:|---:|
| `qslp-planning.test.mjs` | 41.047s | 39.819s | 0 |
| `qslp-e2e.test.mjs` | 40.349s | 34.342s | 0 |
| `qslp-waves-789.test.mjs` | 30.969s | 43.286s | 0 |
| `qslp-operational-conformance.test.mjs` | 30.124s | 0.123s | 0 |
| `cli-legacy-adoption.test.mjs` | 27.375s | 24.267s | 0 |
| **Aggregate root suite** | not recorded | **174.700s** | **0** |
| **`check-all.mjs`** | not recorded | **223.463s** | **0** |

The waves and CLI measurements vary with host/process scheduling; no assertion
was removed or weakened to improve them. The aggregate suite and check-all both
pass with zero errors. `check-all` reported 26/26 checks passed, 1 documented
skip, and 0 errors.
