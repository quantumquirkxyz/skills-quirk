# Installation and Update Prompts

This document contains the canonical, provider-neutral prompts for adopting the Quirk Skills bundle. They are designed for a coding agent or human operator working inside the target repository, without assuming a specific agent product or provider.

The prompts use Git, Node.js, and the host shell available in the target environment. They do not use npm, npx, package publication, or a package registry. Node.js `>=22.14.0` is the supported runtime declared by `package.json`; CI verifies Node.js 22, 24, and 26 compatibility.

## Operating contract

Both prompts follow the same rules:

- Work in English, including generated documentation, commit messages, and push summaries.
- Verify the runtime before any mutation: `node --version` and `node --input-type=module -e "if (typeof import.meta.dirname !== 'string') process.exit(1)"`. Stop if the probe fails; do not silently downgrade the runtime requirement.
- Inspect first and mutate second.
- Use a temporary shallow clone of the canonical repository as the source of truth.
- Run a dry run without `--write` before applying any bundle change. A dry run must write nothing.
- Apply only after the dry-run JSON reports `status: "pass"`; validate only after the write command succeeds.
- Never use `--force` automatically.
- Never overwrite ADRs, project documentation, `CONTEXT.md`, product code, or local skills unless the prompt explicitly allows that path.
- If validation reports missing references for a newly added or updated skill, resolve only the minimal referenced fixture, evaluation, or schema paths needed (for example `evals/behavioral/**`, referenced test files, or `schemas/**`). Keep `docs/`, `adapters/`, `manifests/`, and product code untouched.
- Treat validator-generated traces such as `.agents/skills/platform/traces/*.jsonl` and environment-locked temporary artifacts as evidence or scratch state, never as commit candidates.
- Preserve existing symlinks when they already point to the correct canonical skill.
- Use SHA-256 content comparison so identical files are not rewritten.
- Commit only the intended files.
- Push only after validation and commit succeed, only when publication is authorized, and only to the repository's current branch; never force-push.
- Stop and report evidence when authentication, protected paths, conflicts, or validation failures block completion.

The synchronizer's JSON contract is authoritative. A dry run reports `mode: "dry-run"` and either `status: "pass"` or `status: "blocked"`; an applied run reports `mode: "write"`, `outcome: "passed"`, and the `report` fields `added`, `updated`, `preserved`, `excluded`, `skipped`, and `failed`. Conflict runs include `conflicts`; failed write validation includes `validationErrors`. Do not invent skill counts or treat a local commit as a successful push.
When a consumer intentionally owns a path, pass repeatable `--exclude-glob <pattern>` flags or create `.agents/quirk-sync-ignore.json` containing a JSON array of paths/globs. Exclusions are reported in `report.excluded`, preserved during `--write`, and never silently skipped.

## Prompt A — First installation into a repository

Use this prompt when the target repository does not have a managed Quirk Skills installation.

```text
You are installing the Quirk Skills bundle into the current repository for the first time.

CANONICAL_REPOSITORY = https://github.com/quantumquirkxyz/skills-quirk.git

Work automatically inside the current repository. Use English for every file you create or modify, every commit message, and every final summary. Do not use npm, npx, package installation, or a registry. Use only Git, the host shell, Node.js `>=22.14.0`, and the scripts shipped by the canonical repository; do not assume a provider-specific agent API.

Objective:
Install a valid, reproducible Quirk Skills bundle, preserve the target repository's project-specific content, validate the installation, create one English commit, and push it to the current branch only when publication is authorized and the remote and credentials permit.

First-install safety: use the dry run before `--write`; never overwrite ADRs, `CONTEXT.md`, `README.md`, product code, or local skills. Run `verify-install` only when `bin/skills-quirk.js` exists in the target repository; otherwise record `N/A (not installed in consumer repo)`.

Execution contract:
1. Inspect before editing:
   - Run git status --short, git branch --show-current, and git remote -v.
   - Inspect AGENTS.md, CLAUDE.md, CONTEXT.md, docs/, ADR directories, .agents/, and .claude/.
   - Detect whether .agents/skills, .claude/skills, skills-lock.json, or .agents/quirk-install.json already exist.
   - If a managed or partial installation already exists, stop and use the existing-repository update prompt instead of this prompt.
2. Create a unique temporary directory using the host shell's safe temporary-directory mechanism (for POSIX shells, `mktemp -d`) and clone the canonical repository with:
   git clone --depth 1 https://github.com/quantumquirkxyz/skills-quirk.git <temporary-source>
3. Verify the source contains:
   .agents/skills/
   .claude/skills/
   .agents/skills/platform/sync-bundle.mjs
   skills-lock.json
   skills.json
   docs/how-to/ and docs/explanation/
4. From the canonical checkout, run a dry run against the current repository:
   node <temporary-source>/.agents/skills/platform/sync-bundle.mjs <current-repository>
   Require JSON `mode: "dry-run"` and `status: "pass"`. This command must not write anything. If it exits non-zero or reports `status: "blocked"`, stop and report its `conflicts` and `report` fields.
5. If the dry run is clean, apply the installation:
   node <temporary-source>/.agents/skills/platform/sync-bundle.mjs <current-repository> --write
   Continue only when the command succeeds and reports `mode: "write"` and `outcome: "passed"`. The synchronizer must preserve valid symlinks and generate `.agents/quirk-install.json`.
6. Create or update only the repository-local setup material required by the installation:
   - Keep existing CONTEXT.md and project documentation intact.
   - If CONTEXT.md is absent, create a concise English placeholder that clearly marks repository-specific vocabulary as TODO.
   - Do not create or modify ADR content.
7. Run validation from the target repository root:
   node .agents/skills/platform/validate-skills.mjs
   node .agents/skills/platform/audit-semantics.mjs
    node .agents/skills/platform/fix-compatibility-view.mjs --help
    node .agents/skills/platform/fix-compatibility-view.mjs
   node .agents/skills/platform/check-all.mjs
   if [ -f bin/skills-quirk.js ]; then node bin/skills-quirk.js verify-install; else echo 'N/A (not installed in consumer repo)'; fi
   These are validation commands; do not replace them with a mutating projection command. Continue only if they pass or report only documented advisory warnings. Record every failure.
8. Review `git diff` and `git status` against the initial snapshot. The changed paths must be limited to the installed bundle, its generated compatibility/integrity metadata, and any intentionally created setup file. Do not stage unrelated or pre-existing changes.
9. Create an English commit:
   chore(skills): install quirk skills bundle
10. Push safely only if publication is authorized:
   - Push the current branch to its configured upstream if one exists.
   - If no upstream exists, push the current branch with git push -u origin <current-branch>.
   - Never force-push.
   - If push fails because credentials or branch protection are unavailable, keep the commit locally and report the exact command and failure. A local commit is not a successful push.
11. Remove the temporary source directory and report:
   source revision, synchronizer JSON status/outcome, `report` counts (`added`, `updated`, `preserved`, `skipped`, `failed`), changed paths, validation results, commit SHA, push result, and any remaining manual follow-up.

Stop conditions:
- Stop before writing when the dry run is not `status: "pass"`.
- Stop before committing when protected project files or unrelated changes appear in the diff.
- Stop before pushing when validation fails, publication is not authorized, or the remote is unavailable.
```

## Prompt B — Incremental update for an existing installation

Use this prompt when the target repository already contains Quirk Skills and must receive newer skills without reinstalling the bundle from scratch.

```text
You are updating an existing Quirk Skills installation in the current repository.

CANONICAL_REPOSITORY = https://github.com/quantumquirkxyz/skills-quirk.git

Work automatically inside the current repository. Use English for every file you create or modify, every commit message, and every final summary. Do not use npm, npx, package installation, or a registry. Use only Git, the host shell, Node.js `>=22.14.0`, and the scripts shipped by the canonical repository; do not assume a provider-specific agent API.

Objective:
Synchronize only missing or changed canonical skills and their generated compatibility/integrity metadata. Identical files must remain untouched. Preserve local skills, local modifications, project documentation, ADRs, CONTEXT.md, and product code. Create one English commit and push it to the current branch only when publication is authorized and the remote and credentials permit.

Execution contract:
1. Inspect before editing:
   - Run git status --short, git branch --show-current, and git remote -v.
   - Locate .agents/skills, .claude/skills, skills-lock.json, skills.json, and .agents/quirk-install.json.
   - Record the initial working tree state. Never mix pre-existing user changes into the update commit.
   - If no existing Quirk Skills installation is found, stop and use the first-installation prompt.
2. Create a unique temporary directory using the host shell's safe temporary-directory mechanism (for POSIX shells, `mktemp -d`) and clone the canonical repository:
   git clone --depth 1 https://github.com/quantumquirkxyz/skills-quirk.git <temporary-source>
3. Build a comparison report before writing:
   - Compare canonical skill paths and SHA-256 hashes from the source skills-lock.json against the target.
    - Classify every skill as identical, missing, outdated, locally modified, locally newer, renamed, or removed upstream.
    - Separate conflicts into (a) skill/lock drift (`.agents/skills/**/SKILL.md`, `skills-lock.json`, `skills.json`) and (b) platform/adapter/manifest/documentation divergence (`.agents/AGENTS.md`, `.agents/skills/platform/**`, manifests, agent cards, scripts, `docs/reference/agents/**`, and `docs/how-to/**`).
   - Treat identical files as no-ops. Do not delete and recreate them.
   - Treat locally modified or locally newer skills as conflicts; do not overwrite them automatically.
   - Treat removed upstream skills as review items; do not delete them automatically.
   - Verify every .claude/skills entry is a symlink to the expected .agents/skills target.
4. Run the canonical dry run:
   node <temporary-source>/.agents/skills/platform/sync-bundle.mjs <current-repository> --incremental
    Require JSON `mode: "dry-run"` and `status: "pass"`; inspect `report` before writing. This command must not write anything. Do not use `--force` automatically. A conflict involving a local file, local modification, non-symlink compatibility entry, ADR, CONTEXT.md, README.md, or product documentation is a hard stop unless its exact path has explicit approval and is covered by `--exclude-glob` or `.agents/quirk-sync-ignore.json`.
    - For intentional overrides, rerun with repeatable `--exclude-glob <pattern>` flags or add patterns to `.agents/quirk-sync-ignore.json`; verify every preserved path in `report.excluded`.
    - If the tree is dirty or a prior sync is partial, back it up first with `git diff > .quirk-sync-backup.patch` and `git status --short > .quirk-sync-status.txt`; restore that backup and status before any scoped manual sync.
    - Before writing, save `snapshot=".quirk-sync-status-$(date -u +%Y%m%dT%H%M%SZ).txt"; git status --short > "$snapshot"`. If validation fails, restore the pre-sync state with `git restore --source=HEAD --staged --worktree --pathspec-from-file="$snapshot"` only after reviewing that snapshot; otherwise remove only paths listed in the failed synchronizer report.
    - If a validator reports a missing referenced fixture, evaluation, or schema, copy only that exact minimal referenced path from the temporary source and rerun validation. Do not copy `docs/`, `adapters/`, `manifests/`, or product code.
5. Apply only the safe delta:
   node <temporary-source>/.agents/skills/platform/sync-bundle.mjs <current-repository> --incremental --write
   Continue only when the command succeeds and reports `mode: "write"` and `outcome: "passed"`. The synchronizer must compare file contents and preserve byte-identical files. It may create missing files and update changed bundle-managed files only after the dry run confirms they are safe. It must preserve valid existing compatibility symlinks.
6. Reconcile generated metadata only when required:
   - Update skills-lock.json and skills.json when the canonical bundle changed.
   - Update .agents/quirk-install.json to represent the resulting managed state.
   - Do not rewrite metadata when its content is already identical.
7. Run validation from the target repository root:
   node .agents/skills/platform/validate-skills.mjs
   node .agents/skills/platform/audit-semantics.mjs
    node .agents/skills/platform/fix-compatibility-view.mjs --help
    node .agents/skills/platform/fix-compatibility-view.mjs
   node .agents/skills/platform/check-all.mjs
    if [ -f bin/skills-quirk.js ]; then node bin/skills-quirk.js verify-install; else echo 'N/A (not installed in consumer repo)'; fi
   These are validation commands; do not replace them with a mutating projection command. Continue only if they pass or report only documented advisory warnings. Record every failure.
8. Review the final diff against the initial snapshot:
   - Only missing/outdated canonical skills, necessary compatibility links, lock/manifests, and explicitly allowed bundle metadata may be changed.
   - Identical skills must not appear in the diff.
    - No ADR, CONTEXT.md, README.md, project documentation, or product code may appear in the diff unless its exact path was explicitly approved and excluded from synchronization.
    - Before `git add`, exclude `.agents/skills/platform/traces/*.jsonl`, environment-locked temporary artifacts, backup snapshots, and other validator scratch output.
   - Do not stage pre-existing user changes.
9. If `report.added`, `report.updated`, and required metadata changes are empty, report that the installation is already current and do not create an empty commit.
10. If changes exist, create one English commit:
    chore(skills): update quirk skills bundle
11. Push safely only if publication is authorized:
    - Push the current branch to its configured upstream if one exists.
    - If no upstream exists, push the current branch with git push -u origin <current-branch>.
    - Never force-push.
    - If push fails because credentials or branch protection are unavailable, keep the commit locally and report the exact command and failure. A local commit is not a successful push.
12. Remove the temporary source directory and report:
    source revision, synchronizer JSON status/outcome, `report` counts (`added`, `updated`, `preserved`, `skipped`, `failed`), any `conflicts` or `validationErrors`, changed paths, validation results, commit SHA, push result, and manual follow-up.

Stop conditions:
- Stop before writing when the target has uncommitted changes that overlap the bundle paths or when the dry run is not `status: "pass"`.
- Stop before overwriting any locally modified or locally newer skill.
- Stop before deleting any upstream-removed skill.
- Stop before committing when protected or unrelated paths appear in the diff.
- Stop before pushing when validation fails, publication is not authorized, or the remote is unavailable.
```

## Recommended lifecycle

```mermaid
flowchart TD
    A[Choose prompt] --> B[Inspect target]
    B --> C[Clone canonical source]
    C --> D[Compare and dry-run]
    D --> E{Safe delta?}
    E -->|No| F[Report conflicts]
    E -->|Yes| G[Apply minimal changes]
    G --> H[Validate]
    H --> I{Pass?}
    I -->|No| J[Stop and report]
    I -->|Yes| K[Commit in English]
    K --> L[Push current branch]
```

The first-installation prompt establishes the bundle. The incremental-update prompt is the default maintenance path afterward. The update prompt is intentionally conservative: an equal skill is a no-op, a local modification is surfaced, and an upstream deletion is reviewed rather than silently removed.

## Consumer profile matrix

| Profile | `adapters/` | `manifests/` | `hooks/` | Metadata |
|---|---|---|---|---|
| `skill-lab` | Expected; lab-owned adapters are installed | Expected; bundle manifests are installed | Optional; only declared hooks are installed | `skills-lock.json` required; `skills.json` may contain layer metadata |
| `consumer-minimal` | Not required; do not synthesize it | Not required | Not required | Preserve host metadata; absent host CLI is `N/A` |
| `consumer-with-overrides` | Preserve excluded/local adapter paths | Preserve excluded/local manifest paths | Preserve host hooks unless explicitly included | Layer-level metadata and overrides are valid without per-skill `skills.json` records |

## Layered rollback

Before retrying a scoped sync after any partial failure, back up the target state and review the synchronizer report:

```sh
git diff > .quirk-sync-backup.patch
git status --short > .quirk-sync-status.txt
```

Rollback layers independently; inspect paths before restoring:

```sh
# (a) tracked bundle files only
git restore --source=HEAD --staged --worktree -- .agents/skills .agents/AGENTS.md skills-lock.json skills.json
# (b) compatibility symlinks only
git restore --source=HEAD --staged --worktree -- .claude/skills
# (c) untracked validator and temporary artifacts (remove only reviewed exact paths)
git status --short
```

Never stage validator traces (`.agents/skills/platform/traces/*.jsonl`), locked temp artifacts, backups, or status snapshots. If a trace or temp artifact cannot be removed because the environment denies deletion, report its exact leftover path.
