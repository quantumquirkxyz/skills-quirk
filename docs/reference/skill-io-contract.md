# Portable skill I/O contracts

`schema/skill-io-index.json` is the vendor-neutral input/output index for the
canonical distributable skills. It is derived from each skill's frontmatter and
`## Contract` section; runtime manifests remain adapter-specific and are not the
source of truth for this index.

Each entry contains:

- `artifactType`: the existing output identity declared by the skill;
- `input` and `output`: normalized descriptions, their declaration source, and a
  resolvable JSON Schema reference;
- `coverage`: `domain` when a referenced domain schema exists, or `generic` when
  the portable transport schema is used as an explicit interim contract.

The generic schema is deliberately conservative. It guarantees that an adapter
can transport JSON without inventing domain semantics. A skill can move from
`generic` to `domain` by adding a canonical schema reference; this index and the
validator will then fail closed if that reference is missing or malformed.

## Validation

Generate the deterministic index after a canonical contract change:

```bash
node .agents/skills/platform/validate-skill-io.mjs --write
```

Validate the committed index without rewriting it:

```bash
node .agents/skills/platform/validate-skill-io.mjs --check
```

The check rejects a missing or malformed index, an entry without both I/O
schemas, an invalid schema reference, a missing schema file, or an index that is
stale relative to the canonical skills. It does not alter permissions,
behavioral fixtures, routing decisions, or routing metrics.
