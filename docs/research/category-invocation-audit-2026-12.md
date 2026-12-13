# Category and invocation audit — 2026-12-13

The repository contains 288 canonical SKILL.md files in 38 categories. The distribution surface excludes the platform infrastructure category and exposes 273 bundle skills.

## Main finding

The skills already declare substantial contracts, outputs, risks, evaluators, and stop conditions, but invocation semantics are inconsistent. A caller can often discover what a skill does without being told, in a uniform machine-auditable way:

- when the skill should activate;
- when an adjacent skill should win;
- what the first action must be;
- whether delegation is allowed and how its result is verified;
- what minimum context is required before action.

## Category priorities

| Priority | Categories | Main intervention |
|---|---|---|
| P0 | routing, delivery, project, skill-dev, foundation | Explicit trigger boundaries, non-trigger cases, typed handoffs, and bounded delegation. |
| P0 | finance, quant, sec, web3 | Freshness, authorization, dry-run, risk and irreversible-action barriers. |
| P1 | ai, graph, loop, research, math, physics | Evaluation-first invocation, independent checks, termination budgets, and provenance. |
| P1 | backend, data, db, devops, networking, os, iot, platform | Stack discovery, operational preconditions, failure paths, rollback and observability. |
| P1 | frontend, accessibility, ux, graphic-design, cms, xr | Design brief, target surface, constraints, accessibility and visual acceptance criteria. |
| P2 | docs, professional, product, cs, compilers | Deliverable type, audience, correctness criteria and handoff format. |

## Design decisions

The implementation adds a versioned category profile registry. Each profile defines useWhen, doNotUseWhen, firstAction, and delegation. Skills receive a corresponding Invocation section while retaining their domain-specific procedures. This follows the ecosystem's progressive-disclosure model: metadata routes the request, the skill body supplies the procedure, and references/scripts load only when needed.

Community repositories consistently emphasize that skills are workflows rather than suggestions, and that delegation must remain bounded, observable, and subordinate to the parent agent's authority. These are implementation heuristics, not standards claims.

The category audit is intentionally separate from semantic validation and behavioral evaluation. It measures the presence of invocation controls; it does not claim that a skill performs correctly until routing and execution fixtures prove that behavior.
