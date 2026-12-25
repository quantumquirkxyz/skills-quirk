# Pre-OpenBot remediation audit

**Date:** 2026-12-23
**Repository:** `skills-quirk`
**Baseline commit:** `e9bd69c65ff715b69b6ea3aefbf5b455fd028ccb`
**Scope:** Local repository controls relevant to a future OpenBot integration. No OpenBot integration or remote mutation was performed.

## Executive result

The repository has substantial structural validation and explicit non-operational boundaries, but this baseline is **not ready to treat the GitHub Actions fleet as a safe boundary for untrusted work**. The most important confirmed risks are in the fleet workflow: it grants repository write permission to the workflow, executes an agent in the same job before the push credential is introduced, commits all workspace changes with `git add -A`, and has no independent artifact/schema validation before publication. The worker profile also installs an unpinned CLI.

Local validation passed. That is evidence for the repository's current tests and structural contracts, not proof of fleet isolation or external GitHub configuration. Branch protection, required checks, rulesets, and environment protection were not inspected and remain **unverified**.

## Confirmed findings

### F-01 — Fleet execution and publication share a writable job boundary

`.github/workflows/fleet-worker.yml` declares `contents: write` for the workflow. The agent runs before the final commit/push step, while the same job later makes `GITHUB_TOKEN` available to a shell command that runs `git push`. The workflow then stages the entire checkout using `git add -A` and pushes it.

The workflow does set `persist-credentials: false` on checkout and the runner builds a reduced child environment. Those controls do not make the agent an OS sandbox and do not create an independent publication boundary. A malicious or compromised agent can alter the workspace and repository-local Git configuration before the credential-bearing publication step. The whole-workspace staging behavior also makes unintended changes eligible for publication.

**Risk:** a prompt or agent compromise can influence what the write-capable job publishes.
**Direction:** execute untrusted work in a job/VM with no repository write credential; validate a narrowly scoped artifact and patch in a separate trusted publication job; stage only explicitly allowed paths and validate the resulting diff.

### F-02 — Agent-produced ImplementArtifact is only checked for existence

The workflow checks that `FLEET_IMPLEMENT_ARTIFACT` exists, then uploads it. It does not validate the artifact against `schema/implementation-artifact.schema.json`, bind it to the requested run/issue/base revision, or ensure its evidence and changed paths correspond to the pushed diff.

**Risk:** malformed, mismatched, or misleading handoffs can be published as successful artifacts.
**Direction:** validate schema and identity, enforce path/fixed-point constraints, and perform the validation outside the agent-controlled workspace before publication.

### F-03 — CLI installation is unpinned

`.github/fleet/worker.json` and the canonical fleet skill asset `.agents/skills/routing/parallel-issue-fleet/assets/workers/opencode.json` install `opencode-ai` without a version. The workflow also uses mutable major tags for GitHub Actions (`actions/checkout@v4`, `actions/upload-artifact@v4`).

**Risk:** the same workflow definition can resolve to changing third-party code.
**Direction:** pin package versions and action commits, with a documented update process.

### F-04 — Graph runner does not enforce graph integrity or conditional semantics

`graphWaves` detects cycles but does not reject duplicate node IDs, missing dependency IDs, or malformed nodes. `runGraph` ignores node conditions, only blocks after a failed/unsupported handler, and has no budget, timeout, cancellation, or per-node dependency status contract. In particular, a dependency name not present in the graph is treated as already satisfied by the current wave computation.

**Risk:** invalid graphs can be misinterpreted as executable and conditional nodes may run unconditionally.
**Direction:** validate graph shape and references, define condition evaluation and skipped-node semantics, and enforce execution bounds at the runner seam.

### F-05 — Workflow/graph equivalence is only partially checked

`scripts/compile-workflow.mjs` checks that every graph node maps to a workflow node. It does not check that every workflow node is represented by the graph, that mapped identifiers are unique/injective, or that graph dependencies correspond to workflow dependencies. A valid but incomplete graph can therefore compile.

**Risk:** the graph manifest can silently omit workflow work or diverge in dependency behavior.
**Direction:** validate bidirectional coverage and dependency/condition equivalence; add negative tests for omission, duplicate mapping, and mismatch.

### F-06 — Terminal portfolio handoff accepts a shallow ShipArtifact payload

`orchestration/portfolio/schemas/delivery-terminal-result.schema.json` requires only four properties inside the embedded completed ShipArtifact. `scripts/quirk-portfolio.mjs` checks matching type/status/campaign/work-item values, but does not validate a full ShipArtifact against `schema/ship-artifact.schema.json`, resolve `deliveryArtifactRef`, or bind the reference and payload to a verified artifact digest/fixed point.

**Risk:** a terminal result can advance on a minimal assertion rather than a fully validated shipping artifact.
**Direction:** validate the full artifact contract and its provenance/reference relationship before advancing state.

## Existing controls and design limits

- Fleet inputs are written to a prompt file through an environment variable rather than interpolated into a shell command. Worker profiles use argv arrays and the runner rejects reserved credential environment names.
- Worker profile paths are constrained to `.github/fleet/`, including symlink resolution checks in the runner.
- The fleet documentation explicitly warns that the child environment allowlist is not an OS sandbox and recommends a separate controlled publication job for untrusted workloads.
- The portfolio supervisor role declares no code-writing, Git, network, agent-spawn, or release tools. Portfolio CLI output also marks external connectors as non-operational; inventory relies on supplied snapshots.
- Adapter compilation rejects operational adapters. These are useful local design constraints, but they do not independently isolate a future runtime.
- The distribution matrix currently spans three operating systems and Node versions `22.23.4`, `24.24.0`, and `26.x`. It does not include an explicit assertion that the matrix dimensions or expected result set are complete; this is a coverage limitation rather than a demonstrated failing job.

## External controls not verified

- GitHub branch protection/rulesets for `main`, including required status checks, stale approval dismissal, force-push/deletion restrictions, and administrator bypass.
- Required-check names and whether all relevant workflows are required before merge.
- Repository/environment secret access rules, workflow approval settings, and any organization-level Actions policy.
- Actual runtime isolation guarantees of any future OpenBot integration.

No remote GitHub settings were queried during this audit.

## Baseline validation evidence

Baseline was run before remediation edits. Working tree was clean at the start and remained clean after the discovery commands.

| Check | Result |
|---|---|
| `node --version` | `v24.22.1` |
| `npm run check` | PASS; structural gate reported `status: pass` |
| `npm test` | PASS; no failing tests reported |
| `npm run validate` | PASS; 273 skills, 0 warnings, 0 errors |
| `npm run audit` | PASS; 288 skills, 1769 Markdown files, 0 warnings, 0 errors |
| `npm run security` | PASS; 0 findings |
| `npm run graph` | PASS; 273 skills, no duplicate names or unresolved dependencies |
| `npm run graph:skills` | PASS; 273 nodes / 1324 edges |
| `npm run traceability` | PASS |
| `npm run permissions:check` | PASS; 5 tests |
| `npm run quality:audit` | PASS; 0 errors, 32 warnings, mean score 99.53 |
| `npm run evals:routing:check` | PASS |
| `npm run evals:behavioral:mock` | PASS |
| `npm run portfolio:validate` | PASS; 8 schemas, 10 roles |
| `npm run workflow:compile` | PASS; generated manifest current |
| `npm run workflow:validate` | PASS; no side effects executed |

Passing baseline checks do not clear the confirmed fleet and contract gaps above. All gates must be rerun after remediation; OpenBot readiness must remain unclaimed until those gates pass and external GitHub controls are independently verified.

## Remediation completed in the current working tree

The following local changes were made after the read-only baseline:

- **F-01:** Split fleet execution and publication into separate jobs. The worker job has `contents: read`, creates a binary patch without staging the entire checkout, and excludes workflow/fleet/Git metadata paths. A separate job with `contents: write` validates the handoff and applies the patch without running worker-produced project code before committing and pushing.
- **F-02:** Added the trusted fleet ImplementArtifact schema and bundled validator, enforced artifact-path containment (including symlinks), validated the base SHA, checked acceptance-criteria status and branch identity, and made the publisher validate against files from the base checkout.
- **F-03:** Pinned Actions references in `.github` workflows and the fleet template to full commit SHAs. Pinned the OpenCode npm install to `opencode-ai@1.19.6` in both installed and canonical worker profiles. The npm registry's `npm view opencode-ai version` returned `1.19.6` at the time of this change.
- **F-04:** Graph validation now rejects malformed/duplicate nodes, duplicate/self/missing dependencies, and invalid concurrency. Conditional nodes block when condition semantics are not supplied and are explicitly recorded as skipped when false.
- **F-05:** Workflow compilation now enforces one-to-one, bidirectional node coverage and dependency/condition equality. Graph condition strings were aligned with the workflow, and the generated manifest was refreshed.
- **F-06:** Completed portfolio handoffs now require a full typed ShipArtifact, bind the terminal fixed point to the embedded artifact, resolve the artifact reference within the campaign directory (including symlink checks), and compare the referenced artifact with the embedded payload.
- Removed execution/shipping skills from the portfolio supervisor's direct allowlist; it can coordinate only through orchestration and work-item routing.
- Added an explicit distribution-matrix completeness test for the expected OS and Node dimensions.
- Refreshed the `parallel-issue-fleet` skill hash in `skills-lock.json`, regenerated bundle projections, and regenerated digest-pinned migration evidence after the canonical skill's setup instructions changed.

These are local changes only. The fleet remains a general-purpose arbitrary-code worker with network access and any explicitly configured provider credentials; the job split reduces repository-token exposure but does not create an OS sandbox. Remote branch protection and required-check policy remain unverified.

## Final remediation validation

The new/targeted test set currently includes:

- `tests/fleet-worker-workflow.test.mjs`
- `tests/distribution-matrix.test.mjs`
- `tests/qslp-graph-runner.test.mjs`
- `tests/delivery-control-plane.test.mjs`
- `tests/portfolio-orchestrator.test.mjs`
- `tests/fleet-worker-profile-path.test.mjs`

| Check | Final result |
|---|---|
| `npm run check` | PASS; 26 checks passed, 0 failed, 1 optional memory check skipped |
| `npm test` | PASS; 1031 passed, 0 failed, 0 skipped |
| `npm run validate` | PASS; 273 skills, 0 warnings, 0 errors |
| `npm run audit` | PASS; 288 skills, 1770 Markdown files, 0 warnings, 0 errors |
| `npm run security` | PASS; 0 findings |
| `npm run graph` | PASS; no duplicate names or unresolved dependencies |
| `npm run graph:skills` | PASS; 273 nodes / 1324 edges |
| `npm run traceability` | PASS; 85/85 clauses resolved |
| `npm run permissions:check` | PASS; 5 tests |
| `npm run quality:audit` | PASS; 0 errors, 32 warnings, mean score 99.53 |
| `npm run evals:routing:check` | PASS; 269 rows, 82 negative controls, 0 errors/warnings |
| `npm run evals:behavioral:mock` | PASS; 106 fixtures, 0 broken schemas/crashes; mock mode only |
| `npm run portfolio:validate` | PASS; 8 schemas, 10 roles |
| `npm run workflow:compile` | PASS; generated manifest current |
| `npm run workflow:validate` | PASS; no side effects executed |
| `git diff --check` | PASS |

`actionlint` was not available locally, and no GitHub Actions run was launched. Therefore workflow execution on GitHub, branch protection/rulesets, required status checks, and environment/secret policy remain unverified. **Local repository gates pass; overall OpenBot readiness is not certified until those external controls are inspected and the workflow is exercised in a controlled repository.**
