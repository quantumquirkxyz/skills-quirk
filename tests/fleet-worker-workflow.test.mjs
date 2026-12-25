import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';
import { createHash } from 'node:crypto';
import {
  getPatchPaths,
  validatePatchPaths,
  validatePublication,
  validateWorkerArtifactBinding,
  validateApprovalArtifact,
} from '../.github/fleet/publish-validation.mjs';
import { buildDispatchInputs } from '../.agents/skills/routing/parallel-issue-fleet/scripts/github-actions-provider.mjs';

const workflowPaths = [
  '.github/workflows/fleet-worker.yml',
  '.agents/skills/routing/parallel-issue-fleet/assets/github-actions/fleet-worker.yml',
];
const read = file => fs.readFileSync(path.resolve(file), 'utf8');

test('fleet workflow gives repository write authority only to isolated publication', () => {
  for (const file of workflowPaths) {
    const source = read(file);
    const implement = source.slice(source.indexOf('  implement:'), source.indexOf('\n  publish:'));
    const publish = source.slice(source.indexOf('\n  publish:'));

    assert.match(source, /^permissions:\n  contents: read$/m, file);
    assert.match(implement, /permissions:\n      contents: read/, file);
    assert.doesNotMatch(implement, /GITHUB_TOKEN|contents: write|git push/, file);
    assert.match(implement, /FLEET_BASE_SHA: \$\{\{ inputs\.base_sha \}\}/, file);
    assert.match(implement, /FLEET_ALLOWED_PATHS: \$\{\{ inputs\.allowed_paths \}\}/, file);
    assert.match(implement, /--base-revision "\$FLEET_BASE_SHA"/, file);
    assert.match(implement, /\[\[ ! "\$FLEET_BASE_SHA" =~ \^\[0-9a-fA-F\]\{40\}\$ \]\]/, file);
    assert.match(implement, /git add -N -- \./, file);
    assert.match(implement, /:!\.github\/workflows\/\*\*/, file);
    assert.match(implement, /:!\.github\/fleet\/\*\*/, file);
    assert.match(implement, /realpath -e "\$FLEET_IMPLEMENT_ARTIFACT"/, file);

    assert.match(publish, /needs: implement/, file);
    assert.match(publish, /contents: write/, file);
    assert.match(publish, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/, file);
    assert.match(publish, /FLEET_ISSUE_TITLE: \$\{\{ inputs\.issue_title \}\}/, file);
    assert.match(publish, /git commit -m "feat\(fleet\): \$\{commit_subject\}"/, file);
    assert.doesNotMatch(publish, /git commit -m "feat\(fleet\): issue \$\{FLEET_ISSUE_ID\}"/, file);
    assert.match(publish, /git apply --check --index/, file);
    assert.match(publish, /publish-validation\.mjs/, file);
    assert.match(publish, /'diff', '\-\-cached', '\-\-name-only', '\-z'/, file);
    assert.match(publish, /implementation-artifact\.json/, file);
    assert.match(publish, /\.github\/fleet\/implement-artifact\.schema\.json/, file);
    assert.doesNotMatch(publish, /npm test|npm run lint|bash \.github\/fleet\/quality\.sh/, file);
  }
});

test('fleet ImplementArtifact schema rejects incomplete or false-completion handoffs', () => {
  const schema = JSON.parse(read('.github/fleet/implement-artifact.schema.json'));
  const valid = {
    status:'partial',
    nextConsumer:'publish-open-pr',
    validation:{ acceptanceCriteriaMet:true },
    qualityGateResults:{ gateIde:'skipped', gatePreCommit:'pass', gateCi:'skipped' },
    commitSha:'a'.repeat(40),
    branch:'fleet/issue-1',
    runId:'run-1',
    issueId:'1',
    baseSha:'b'.repeat(40),
    changedPaths:['src/file.mjs'],
    patchDigest:'c'.repeat(64),
  };
  assert.deepEqual(validateJson(schema, valid), []);
  assert.ok(validateJson(schema, { ...valid, branch:undefined }).length > 0);
  assert.ok(validateJson(schema, { ...valid, runId:undefined }).length > 0);
  assert.ok(validateJson(schema, { ...valid, changedPaths:undefined }).length > 0);
  assert.ok(validateJson(schema, { ...valid, status:'completed' }).length > 0);
});

test('publisher accepts only exact dispatch identity, allowed resulting paths, and patch digest', () => {
  const patch = Buffer.from('patch bytes');
  const artifact = {
    runId:'run-1',
    issueId:'1',
    baseSha:'b'.repeat(40),
    changedPaths:['src/file.mjs'],
    patchDigest:createHash('sha256').update(patch).digest('hex'),
  };
  const trusted = { runId:'run-1', issueId:'1', baseSha:'b'.repeat(40) };
  const input = { artifact, patch, actualPaths:['src/file.mjs'], allowedPaths:['src/file.mjs'], expected:trusted };
  assert.deepEqual(validatePublication(input), []);
  assert.match(validatePublication({ ...input, actualPaths:['.github/workflows/pwn.yml'] }).join(' '), /not allowed/);
  assert.match(validatePublication({ ...input, actualPaths:['src/other.mjs'] }).join(' '), /do not match/);
  assert.match(validatePublication({ ...input, expected:{ ...trusted, runId:'run-2' } }).join(' '), /runId/);
  assert.match(validatePublication({ ...input, expected:{ ...trusted, issueId:'2' } }).join(' '), /issueId/);
  assert.match(validatePublication({ ...input, expected:{ ...trusted, baseSha:'d'.repeat(40) } }).join(' '), /baseSha/);
  assert.match(validatePublication({ ...input, artifact:{ ...artifact, patchDigest:'0'.repeat(64) } }).join(' '), /patchDigest/);
  assert.match(validatePublication({ ...input, allowedPaths:['src/../secret'] }).join(' '), /safe repository-relative/);
  assert.match(validatePatchPaths(['.github/workflows/evil.yml'], ['.github/workflows/evil.yml']).join(' '), /publisher-protected/);
  assert.match(validatePatchPaths(['src/../secret'], ['src/../secret']).join(' '), /safe repository-relative/);
});

test('publisher includes both sides of renames in pre-apply allowlist checks', () => {
  const patch = [
    'diff --git a/.github/workflows/old.yml b/src/new.yml',
    'similarity index 100%',
    'rename from .github/workflows/old.yml',
    'rename to src/new.yml',
    '',
  ].join('\n');
  const patchFile = path.join(os.tmpdir(), `fleet-rename-${process.pid}.patch`);
  fs.writeFileSync(patchFile, patch);
  try {
    const paths = getPatchPaths(patchFile);
    assert.deepEqual(paths, ['src/new.yml', '.github/workflows/old.yml']);
    assert.match(validatePatchPaths(paths, ['src/new.yml']).join(' '), /not allowed/);
  } finally {
    fs.rmSync(patchFile, { force:true });
  }
});

test('trusted patch preparation rejects mismatched worker artifact identity and paths', () => {
  const input = {
    artifact:{
      runId:'run-1',
      issueId:'1',
      baseSha:'b'.repeat(40),
      changedPaths:['src/file.mjs'],
    },
    runId:'run-1',
    issueId:'1',
    baseSha:'b'.repeat(40),
    changedPaths:['src/file.mjs'],
  };
  assert.deepEqual(validateWorkerArtifactBinding(input), []);
  assert.match(validateWorkerArtifactBinding({
    ...input,
    artifact:{ ...input.artifact, runId:'run-2' },
  }).join(' '), /runId/);
  assert.match(validateWorkerArtifactBinding({
    ...input,
    artifact:{ ...input.artifact, changedPaths:['src/other.mjs'] },
  }).join(' '), /changedPaths/);
});

test('publisher extracts patch paths before apply for pre-apply allowlist enforcement', () => {
  const patch = [
    'diff --git a/src/file.mjs b/src/file.mjs',
    'new file mode 100644',
    'index 0000000..b1',
    '--- /dev/null',
    '+++ b/src/file.mjs',
    '@@ -0,0 +1 @@',
    '+content',
    '',
  ].join('\n');
  const patchFile = path.join(os.tmpdir(), `fleet-test-${process.pid}.patch`);
  fs.writeFileSync(patchFile, patch);
  try {
    const paths = getPatchPaths(patchFile);
    assert.deepEqual(paths, ['src/file.mjs']);
    assert.deepEqual(validatePatchPaths(paths, ['src/file.mjs']), []);
    assert.match(validatePatchPaths(paths, ['src/other.mjs']).join(' '), /not allowed/);
  } finally {
    fs.rmSync(patchFile, { force:true });
  }
});

test('fleet dispatch requires a trusted explicit path allowlist', () => {
  const options = {
    runId:'run-1', issueId:'1', issueTitle:'Task', branch:'fleet/issue-1',
    baseSha:'b'.repeat(40), allowedPaths:['src/file.mjs'],
  };
  assert.equal(buildDispatchInputs(options).allowed_paths, '["src/file.mjs"]');
  assert.throws(() => buildDispatchInputs({ ...options, allowedPaths:undefined }), /allowedPaths/);
  assert.throws(() => buildDispatchInputs({ ...options, allowedPaths:['../secret'] }), /allowedPaths/);
  assert.throws(() => buildDispatchInputs({ ...options, allowedPaths:['.github/workflows/ci.yml'] }), /allowedPaths/);
});

test('fleet workflow third-party actions are pinned to full commit SHAs', () => {
  for (const file of workflowPaths) {
    const refs = [...read(file).matchAll(/uses:\s*([^\s]+)/g)].map(match => match[1]).filter(ref => !ref.startsWith('./'));
    assert.ok(refs.length > 0, file);
    for (const ref of refs) assert.match(ref, /@[a-f0-9]{40}$/, `${file}: ${ref}`);
  }
});

test('OpenCode worker profile pins its package version in canonical and installed copies', () => {
  for (const file of [
    '.github/fleet/worker.json',
    '.agents/skills/routing/parallel-issue-fleet/assets/workers/opencode.json',
  ]) {
    const profile = JSON.parse(read(file));
    assert.deepEqual(profile.setup[0].slice(0, 3), ['npm', 'install', '-g'], file);
    assert.match(profile.setup[0][3], /^opencode-ai@\d+\.\d+\.\d+$/, file);
  }
});

test('OpenCode dependency has a trusted integrity record and approvals fail closed', () => {
  const manifest = JSON.parse(read('.github/fleet/dependency-integrity.json'));
  const entry = manifest.packages['opencode-ai@1.19.6'];
  assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]+=*$/);
  const approval = {
    campaignId:'campaign-1', runId:'run-1', operationId:'op-1', repository:'owner/repo',
    branch:'fleet/issue-1', baseSha:'b'.repeat(40), headSha:'h'.repeat(40), fixedPoint:'fp',
    artifactDigest:'d'.repeat(64), effect:'push', approver:'human',
    approvedAt:'2026-12-24T00:00:00.000Z', expiresAt:'2026-12-25T00:00:00.000Z',
  };
  assert.deepEqual(validateApprovalArtifact(approval, {
    now:new Date('2026-12-24T12:00:00.000Z'),
    expected:{ campaignId:'campaign-1', runId:'run-1', operationId:'op-1', repository:'owner/repo', branch:'fleet/issue-1', baseSha:'b'.repeat(40), effect:'push' },
    artifactDigest:'d'.repeat(64), headSha:'h'.repeat(40),
  }), []);
  assert.match(validateApprovalArtifact({ ...approval, artifactDigest:'0'.repeat(64) }, { artifactDigest:'d'.repeat(64) }).join(' '), /artifactDigest/);
  assert.match(validateApprovalArtifact({ ...approval, expiresAt:'2026-12-24T11:00:00.000Z' }, { now:new Date('2026-12-24T12:00:00.000Z') }).join(' '), /expired/);
});

test('fleet publisher schema validator is bundled with the template', () => {
  const installed = read('.github/fleet/json-schema-validator.mjs');
  const asset = read('.agents/skills/routing/parallel-issue-fleet/assets/github-actions/json-schema-validator.mjs');
  assert.equal(installed, asset);
  for (const file of workflowPaths) assert.match(read(file), /from '\.\/\.github\/fleet\/json-schema-validator\.mjs'/, file);
  assert.equal(read('.github/fleet/publish-validation.mjs'), read('.agents/skills/routing/parallel-issue-fleet/assets/github-actions/publish-validation.mjs'));
  assert.equal(read('.github/fleet/implement-artifact.schema.json'), read('.agents/skills/routing/parallel-issue-fleet/assets/github-actions/implement-artifact.schema.json'));
});
