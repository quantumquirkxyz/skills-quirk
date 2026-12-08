---
description: "Run vendor-neutral QSLP across every canonical Skill with fixed-point-bound inventory, approvals, typed handoffs, fail-closed recovery, and auditable campaign artifacts."
---
# qslp-autopilot

When to use: Run vendor-neutral QSLP across every canonical Skill with fixed-point-bound inventory, approvals, typed handoffs, fail-closed recovery, and auditable campaign artifacts.

## Workflow

1. Read the canonical skill at .agents/skills/routing/qslp-autopilot/SKILL.md and execute its Process.

## Deliverables

- autopilot artifact

## Guardrails

- risk: high; trust tier: 4; approval required: yes
- side effects: delegated-local-repository-effects-only, delegated-remote-effects-only-with-explicit-effect-approval
- isolation: none; model tier: router

Stop when: Return one schema-valid QSLP campaign artifact when every canonical Skill has an explicit disposition and required waves are evidenced, or at a declared approval, blocker, stale point, unknown outcome, bounded-budget stop, or other terminal state; never silently omit a Skill or continue after a terminal condition.
