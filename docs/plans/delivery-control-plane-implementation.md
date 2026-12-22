# Delivery Control Plane Implementation Plan

## Scope

Add a declarative, runtime-neutral software-delivery control plane in this
repository only. Preserve the existing QSLP autopilot and reuse the repository's
QSLP graph runner, artifact conventions, schemas, approval policy, and bounded
loop infrastructure where they fit. Adapter files describe capabilities only;
they do not execute external runtimes.

## Existing-system findings

- The working tree was clean at inspection.
- Existing infrastructure includes QSLP campaigns/checkpoints, graph wave
  execution, approval and remote-effect ledgers, artifact validation, loop
  budgets, runtime adapter conformance, idempotency, and local fleet execution.
- `scripts/qslp-graph-runner.mjs` is a small dependency-wave runner, while
  `.agents/skills/platform/dag-scheduler.mjs` is the validated ticket-DAG
  scheduler. New workflow validation should compose/reuse these rather than
  introduce an incompatible graph execution model.
- Existing QSLP workflows and delivery skills are the semantic source for
  workflow steps. QSLP's existing `qslp-autopilot.mjs` must remain unchanged.
- New preview tooling must remain read-only and must not spawn agents or perform
  remote effects.

## Implementation sequence

1. Define the workflow, bounded review/fix loop, role contracts, effect policy,
   runtime-neutral adapter capability manifests, and artifact schemas.
2. Define the delivery graph using the existing dependency vocabulary and add a
   deterministic compiler that validates skill references, role references,
   dependencies, schemas, and graph cycles.
3. Add a preview/plan/validate/checkpoint/status CLI. Preview and plan are
   read-only; campaign checkpoint writes are explicit, local, and constrained
   below `artifacts/delivery/<campaignId>/`. Unknown effects require
   reconciliation and are never replayed.
4. Add focused tests for valid/invalid definitions, deterministic compilation,
   graph waves/cycles, role permissions, loop bounds, approval pauses,
   checkpoint safety, stale fixed points, unknown outcomes, and preview
   non-mutation.
5. Document the separate preparation and delivery workflows, validation and
   preview commands, approval gates, and future-only runtime integrations.
6. Run workflow-specific tests, then the repository validation gates and review
   generated-file/status consistency. Do not modify OpenBot or other runtimes.

## Baseline (before edits)

- `node --version`: `v24.22.1` (pass; repository requires Node.js >=22.14.0).
- `npm run check`: PASS, 26 checks passed, 0 failed, 1 documented skip, 313
  warnings, 0 errors.
- `npm test`: PASS, 995 tests passed, 0 failed, 0 skipped.

## Constraints and residual risks

- No new dependencies are planned; parsers and validators should use existing
  repository tooling or dependency-free Node.js code.
- The control plane is declarative/local preview only. It does not provide a
  live agent scheduler, remote adapter, or automatic merge/release/deployment.
- All external effects remain approval-gated or forbidden by default.
