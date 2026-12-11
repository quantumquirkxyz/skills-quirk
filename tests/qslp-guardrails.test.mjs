import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const root = repositoryRoot(import.meta.url);
const skillPath = path.join(root, '.agents/skills/routing/qslp-autopilot/SKILL.md');

test('QSLP guardrails are available in the compacted prefix', () => {
  const source = fs.readFileSync(skillPath, 'utf8');
  const prefix = source.split(/\r?\n/).slice(0, 150).join('\n');

  assert.match(source, /^version: 8$/m);
  assert.match(prefix, /^## Guardrails$/m);
  for (const rule of [
    'Never silently omit',
    'Never treat a transcript',
    'Never infer authority',
    'Never execute `SKILL.md`',
    'Do not claim completion',
    'Do not hand-edit generated views',
  ]) {
    assert.match(prefix, new RegExp(rule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), rule);
  }
});
