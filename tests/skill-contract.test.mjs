import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { normalize, validate } from '../scripts/validate-skill-contract.mjs';

const ROOT = process.cwd();

test('legacy canonical skills normalize into the unified contract', () => {
  const file = path.join(ROOT, '.agents', 'skills', 'foundation', 'codebase-design', 'SKILL.md');
  const contract = normalize(file);
  assert.equal(contract.id, 'foundation/codebase-design');
  assert.equal(contract.spectral_band, 'spectral:standard');
  assert.match(contract.provenance.contentHash, /^sha256:[a-f0-9]{64}$/);
  assert.equal(validate(contract).errors.length, 0);
});

test('strict validation requires refusal conditions for high-risk contracts', () => {
  const contract = {
    contractVersion: 1,
    id: 'ops/example',
    version: 1,
    category: 'ops',
    workflow_profile: 'ops-sec-mcp',
    spectral_band: 'spectral:strict',
    risk_level: 'high',
    inputs: [],
    outputs: [],
    preconditions: [],
    refusal_conditions: [],
    allowed_tools: ['Read'],
    side_effect_scope: 'external-gated',
    provenance: { source: 'test', sourcePath: 'fixture', contentHash: `sha256:${'a'.repeat(64)}` },
    fixtures: [],
  };
  assert.ok(validate(contract).warnings.some((warning) => warning.includes('refusal_conditions')));
});

test('local merge and rebase effects do not require an external tool', () => {
  const file = path.join(ROOT, '.agents', 'skills', 'delivery', 'resolving-merge-conflicts', 'SKILL.md');
  const contract = normalize(file);
  assert.equal(contract.side_effect_scope, 'local-write');
  assert.ok(!validate(contract).warnings.some((warning) => warning.includes('external tool')));
});

test('category profiles declare all spectral bands and workflow profiles', () => {
  const profiles = JSON.parse(fs.readFileSync(path.join(ROOT, 'category-invocation-profiles.json'), 'utf8'));
  assert.deepEqual(Object.keys(profiles.spectralBands).sort(), ['spectral:fast', 'spectral:standard', 'spectral:strict']);
  for (const name of ['software-eng', 'skill-lab', 'docs-context', 'ops-sec-mcp', 'repo-adoption']) {
    assert.ok(profiles.workflowProfiles[name]?.steps?.length, `${name} workflow is missing steps`);
  }
});
