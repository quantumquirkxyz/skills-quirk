# Skill quality contract

This repository treats a skill as a versioned interface, not as a prompt fragment. A portable skill has three observable layers:

1. **Discovery:** stable identity, concise routing description, explicit inputs, capabilities, risk, side effects, dependencies, and compatible harnesses.
2. **Procedure:** a bounded contract, ordered process, guardrails, failure states, and a stop condition that another agent can execute without inventing missing steps.
3. **Evidence:** structured output, evaluator references, fixtures or tests, provenance, and a completion section that makes verification possible.

Rules belong in always-loaded instruction files. Skills contain task-specific procedures and resources. Agents define a focused role and tool boundary. Hooks and CI enforce deterministic constraints that prose cannot reliably enforce. Do not duplicate the same rule across these layers unless the duplication is an intentional compatibility projection.

## Quality gate

Run the deterministic audit with:

```bash
npm run quality:audit
node scripts/skill-quality-audit.mjs --json
```

The audit is intentionally conservative. It reports missing contract metadata, missing procedure sections, missing evidence language, routing-budget overflow, duplicate identities, and requests for hidden chain-of-thought. It is a review signal, not a substitute for the semantic validator, security scanner, behavioral fixtures, or human review.

Process adherence is evaluated separately from task outcome. `scripts/trace-process-verifier.mjs` consumes a trace and a declarative contract for required, ordered, and forbidden events. A trace may therefore report `taskSuccess: true` while `processAdherence: failed`; this prevents a correct-looking final artifact from hiding an unauthorized or unsafe procedure.

## Update protocol

When refining a skill:

- change the canonical `SKILL.md`, never a generated alias;
- add or update a behavioral fixture when behavior changes;
- keep outputs and stop conditions machine-checkable;
- record external research as dated evidence with a source and confidence;
- run the quality audit, semantic audit, security scan, and relevant fixtures;
- regenerate projections and the lockfile only after the canonical source is valid.

This contract follows the current cross-tool direction: portable `SKILL.md` directories for specialized workflows, scoped instruction files for project conventions, custom agents for roles, and executable evaluation for trust.
