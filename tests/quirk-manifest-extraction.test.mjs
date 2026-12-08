import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildQuirkManifest, hashFrontmatter } from '../.agents/skills/platform/scripts/extract-quirk-manifests.mjs';

const root = path.resolve('.');

test('quirk manifest keeps portable fields out of quirk metadata', () => {
  const manifest = buildQuirkManifest(
    { domain: 'delivery', name: 'example' },
    { name: 'example', description: 'Example', license: 'MIT', risk: 'high', trustTier: '3', sideEffects: ['write-code'] },
  );
  assert.equal(manifest.skill, 'delivery/example');
  assert.deepEqual(Object.keys(manifest.metadata).sort(), ['risk', 'sideEffects', 'trustTier']);
  assert.match(manifest.frontmatterHash, /^[0-9a-f]{64}$/);
});

test('quirk manifest extraction is deterministic and dry-run safe', () => {
  const script = path.join(root, '.agents/skills/platform/scripts/extract-quirk-manifests.mjs');
  const result = JSON.parse(execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8' }));
  assert.equal(result.status, 'pass');
  assert.equal(result.mode, 'dry-run');
  assert.equal(result.skills, 273);
  assert.equal(fs.existsSync(path.join(root, '.agents/skills/delivery/code-review/quirk.manifest.json')), false);
  assert.equal(hashFrontmatter({ b: 2, a: 1 }), hashFrontmatter({ a: 1, b: 2 }));
});
