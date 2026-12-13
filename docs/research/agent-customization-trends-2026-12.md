# Agent customization trends — December 2026

Research window: 2026-11-13 through 2026-12-13. The findings below are limited to practices that can be translated into this repository without depending on a particular model vendor or MCP implementation.

## Verified signals

- VS Code documents Agent Skills as portable directories containing instructions, scripts, examples, and resources; it distinguishes them from always-applied custom instructions and emphasizes on-demand loading and composition. Source: https://code.visualstudio.com/docs/agent-customization/agent-skills (retrieved 2026-12-13).
- VS Code's customization guidance separates project instructions, skills, custom agents, and hooks by purpose: conventions, reusable procedures, focused roles, and deterministic lifecycle actions. Source: https://code.visualstudio.com/docs/agent-customization/overview (retrieved 2026-12-13).
- OpenAI's agent configuration guidance recommends schema-constrained output for structured results, inspecting traces, and keeping instruction/tool configuration within a bounded context budget. Source: https://developers.openai.com/api/docs/guides/agents-api/configuration (retrieved 2026-12-13).
- GitHub's current agent guidance emphasizes specialized roles, executable commands, explicit boundaries, concrete examples, and testing rather than vague general-purpose prompts. Source: https://github.blog/ai-and-ml/github-copilot/how-to-write-a-great-agents-md-lessons-from-over-2500-repositories/ (retrieved 2026-12-13).
- Recent empirical work on instruction files reports that multiple coexisting instruction formats can diverge and recommends explicit structural categories plus alignment checks. Source: https://arxiv.org/abs/2612.08011 (retrieved 2026-12-13).

## Repository implications

1. Keep canonical skills portable and load-on-demand; retain compatibility projections only as generated views.
2. Make quality measurable at the discovery, procedure, and evidence layers. A new deterministic `skill-quality-audit.mjs` reports these dimensions without replacing existing validators.
3. Treat every prompt, skill, rule, and agent change as a behavior change: pair it with a fixture, regression evidence, and a reproducible audit.
4. Detect cross-format drift between root instructions, `.agents/AGENTS.md`, generated adapters, and compatibility views instead of assuming equivalent files remain equivalent.
5. Prefer concise rationale and observable evidence over requests to expose hidden chain-of-thought; the audit flags the latter as a maintainability and portability risk.

## Confidence and limits

The sources establish direction and documented product behavior, not a universal ranking of prompting techniques. Vendor-specific features are therefore recorded as evidence for design principles only. This repository remains agent-agnostic: no new requirement depends on a vendor API, MCP server, or proprietary runtime.
