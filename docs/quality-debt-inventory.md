# Quality debt inventory

Source: refreshed 2026-12-13 with `.agents/skills/platform/quality-scorer.mjs` and `scripts/skill-quality-audit.mjs` across canonical `SKILL.md` files (symlink aliases excluded). The quality scorer and the contract audit measure different properties; neither replaces the semantic validator or behavioral evidence.

The repository currently distinguishes **288 canonical skills** from generated aliases and platform infrastructure. Distribution projections intentionally expose **273 bundle skills**; this difference must not be interpreted as data loss. Every historical count in this document or related reports should include its date, commit, scope, and metric definition.

The current baseline covers **288 canonical skills**:

- Median quality score: **73/100**
- Mean quality score: **73.3/100**
- Grade distribution: **4 A**, **26 B**, **193 C**, **65 D**, **0 F**
- **4 skills** reach tier `STANDARD`; **0** reach tier `POWERFUL`

## Remediation target

The roadmap target is to move all skills to at least grade C:

1. Phase 0: publish this debt inventory and keep the gate visible.
2. Phase 1: remediate the first 20 D/F skills with a minimum D→C template.
3. Phase 2: remediate two additional batches of 20 skills each.

Minimum D→C template:

- Add explicit observable output or evidence section.
- Add or cite a schema for structured artifacts.
- Add at least one regression fixture or behavioral acceptance clause.
- Declare side effects and untrusted-input handling when relevant.

Recompute the full canonical-skill summary with `scoreSkill` before selecting each remediation batch; do not reuse an older research snapshot as the current baseline.
