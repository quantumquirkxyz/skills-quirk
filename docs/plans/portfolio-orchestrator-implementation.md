# Portfolio Orchestrator Implementation Plan

## Scope and boundary

Add a deterministic repository-work portfolio layer to `skills-quirk`. It will
normalize configured local inputs, prioritize and dependency-order work, persist
portfolio snapshots/checkpoints, classify failures into bounded repair or
escalation routes, and preview the next safe delivery action. It will not poll
GitHub, invoke external agents, push branches, create PRs, merge, close issues,
release, deploy, or claim automatic repair execution.

## Existing-system findings

- The working tree is clean at task start; the prior delivery-control-plane
  commits are present on `main`.
- `scripts/qslp-graph-runner.mjs` provides dependency waves, and the existing
  fleet planner, QSLP planning, idempotency, remote-effect reconciliation, and
  schema utilities provide reusable patterns.
- Existing delivery workflow is declarative and preview-only. Portfolio
  integration must consume its terminal artifact contract and not bypass it.
- GitHub/project/CI/security inputs are configurable source records. This phase
  normalizes supplied snapshots and does not make network calls.

## Implementation sequence

1. Add portfolio schemas, inventory-source contracts, deterministic priority,
   dependency/conflict, queue, recovery, and escalation policies.
2. Add portfolio/repair role manifests with least-privilege boundaries.
3. Implement pure portfolio helpers for normalization, deduplication,
   deterministic scoring, dependency waves, conflict detection, next-item
   selection, failure classification, repair routing, and queue advancement.
4. Implement a CLI for `inventory`, `plan`, `queue`, `preview`, `status`,
   `resume`, `reconcile`, and `escalations`; local writes are limited to explicit
   checkpoint/snapshot records under `artifacts/portfolio/<campaignId>/`.
5. Add tests for requested ordering, dependency, conflict, failure-route,
   continuation, checkpoint, idempotency, and safety behavior; add mock
   behavioral fixtures.
6. Document the boundary between deterministic Quirk policy and future runtime
   execution, run repository and portfolio gates, inspect diff, and commit only
   after validation.

## Declared loop budget (up front)

- `stepLimit`: 24
- `costLimit`: 24 abstract units
- `wallTimeLimitMs`: 600000
- `maxConsecutiveFormatErrors`: 2
- `repeatThreshold`: 2
- `repeatWindow`: 8
- `pingPongWindow`: 8
- Recovery ordering: caller budget > portfolio loop budget > per-failure retry
  budget; inherited limits are never relaxed.
- Stop on repeated unchanged work, stale fixed points, unknown remote outcome,
  invalid handoff, unsafe effect, or budget exhaustion. No blind retry.

## Baseline before edits

- `node --version`: `v24.22.1`.
- `npm run check`: PASS, 26 checks passed, 0 failed, 1 documented skip.
- `npm test`: PASS, 1004 tests passed, 0 failed (latest prior committed phase).
- `git status --short`: clean.

## Residual-risk statement

External source collection and agent execution are deferred to a runtime
adapter. Persisted local snapshots can become stale; resume must compare source
and fixed-point digests, and any unobserved effect must remain `OUTCOME_UNKNOWN`
until reconciled. Deterministic prioritization is a policy aid, not an
authorization to change scope or perform destructive work.
