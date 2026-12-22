# Phase 3 root-test latency

Measured on the fresh clone at `a8bcd1e119af16089f15f3393999abeea2df5693` on 2026-12-21. Each `tests/*.test.mjs` file was run separately with `node --test`; all files exited 0.

## Slowest files

| Rank | File | Duration |
|---:|---|---:|
| 1 | `tests/qslp-planning.test.mjs` | 41.047s |
| 2 | `tests/qslp-e2e.test.mjs` | 40.349s |
| 3 | `tests/qslp-waves-789.test.mjs` | 30.969s |
| 4 | `tests/qslp-operational-conformance.test.mjs` | 30.124s |
| 5 | `tests/cli-legacy-adoption.test.mjs` | 27.375s |

The six slowest files account for the largest observed latency cluster; `tests/qslp-remote-effects.test.mjs` was sixth at 26.948s.

## Proposal (not applied)

1. Profile the top six with `node --test --test-reporter=spec` and trace child-process/server waits to distinguish intentional integration coverage from avoidable sleeps.
2. Replace fixed sleeps and real-time retry loops with injectable clocks, deterministic barriers, and fake timers where the assertion does not require wall-clock behavior.
3. Keep one small smoke test per QSLP path in the default root gate; move long end-to-end/remote-effect scenarios behind an explicit integration lane if the repository's CI policy permits it.
4. Reuse one fixture/campaign setup per test file and avoid repeated subprocess/bootstrap work; do not weaken assertions or remove reconciliation coverage.
5. Measure `check-all.mjs` itself before and after. The root suite is launched as one Node process by `check-all`, so individual-file totals are an upper-bound diagnostic, not the gate duration. A comfortably sub-150s gate should retain a 30s margin after measuring the parallel structural checks.
