import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';
import { collectManifestInputs } from '../.agents/skills/platform/scripts/build-runtime-manifests.mjs';
import {
  adaptRuntimeManifest,
  buildPermissionContract,
  loadPermissionPolicy,
  validatePermissionContract,
} from '../.agents/skills/platform/adapters/permissions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'skill-permission-contract.schema.json'), 'utf8'));
const policy = loadPermissionPolicy(ROOT);

test('permission policy declares a least-privilege boundary', () => {
  assert.equal(policy.permissionBoundary.version, 1);
  assert.deepEqual(policy.permissionBoundary.defaultAllowedTools, ['Read', 'Grep', 'Glob']);
  assert.equal(policy.permissionBoundary.unknownTools, 'deny');
  assert.equal(policy.permissionBoundary.requireApprovalCoverage, true);
  assert.ok(policy.permissionBoundary.approvalRequiredForTools.includes('Bash'));
});

test('legacy runtime manifests project to schema-valid explicit contracts', () => {
  const inputs = collectManifestInputs(ROOT);
  assert.ok(inputs.length >= 250);
  for (const input of inputs) {
    const adapted = adaptRuntimeManifest(input.manifest, policy);
    assert.equal(adapted.status, 'valid', `${input.skill}: ${adapted.errors.join('; ')}`);
    assert.deepEqual(validateJson(schema, adapted.contract), [], input.skill);
    assert.ok(adapted.contract.allowedTools.length > 0, input.skill);
    assert.equal(adapted.contract.leastPrivilege.unknownToolsDenied, true, input.skill);
  }
});

test('approvalFor is backward-compatible when older manifests omit its entries', () => {
  const manifest = {
    skill: 'delivery/legacy-writer', version: 1,
    execution: { tools: { allow: ['Read', 'Write'], deny: [] } },
    guardrails: { sideEffects: ['write-files'], approvalRequired: true, approvalFor: [] },
  };
  const contract = buildPermissionContract(manifest, policy);
  assert.deepEqual(contract.approval.declaredFor, []);
  assert.deepEqual(contract.approval.effectiveFor, ['write-files']);
  assert.deepEqual(validatePermissionContract(contract, policy), []);
});

test('unknown tools, overlapping lists, and missing approval fail closed', () => {
  const contract = {
    schemaVersion: 1,
    skill: 'test/unsafe',
    source: { kind: 'runtime-manifest', version: 1, frontmatterHash: null },
    allowedTools: ['Read', 'Bash', 'UnknownTool'],
    deniedTools: ['Bash'],
    sideEffects: ['write-files'],
    approval: { required: false, declaredFor: [], effectiveFor: [], mode: 'declared' },
    leastPrivilege: { unknownToolsDenied: true, allowDenyDisjoint: true, policyValidated: true },
  };
  const errors = validatePermissionContract(contract, policy);
  assert.ok(errors.some((error) => error.includes('UnknownTool')));
  assert.ok(errors.some((error) => error.includes('overlap')));
  assert.ok(errors.some((error) => error.includes('approval')));
});

test('a read-only contract remains explicitly bounded', () => {
  const contract = adaptRuntimeManifest({
    skill: 'test/read-only', version: 1,
    execution: { tools: { allow: ['Read', 'Grep', 'Glob'], deny: [] } },
    guardrails: { sideEffects: [], approvalRequired: false, approvalFor: [] },
  }, policy);
  assert.deepEqual(contract.contract.approval, {
    required: false, declaredFor: [], effectiveFor: [], mode: 'read-only',
  });
  assert.deepEqual(validateJson(schema, contract.contract), []);
});
