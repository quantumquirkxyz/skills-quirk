import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const skills = [
  'data/data-catalog',
  'data/data-warehouse-modeling',
  'data/semantic-layer',
  'delivery/contribution-workflow-optimizer',
  'delivery/diagnosing-bugs',
  'delivery/loop-budget',
  'delivery/prototype',
  'delivery/research',
  'engineering/improve-codebase-architecture',
  'frontend/astro',
  'frontend/design-system',
  'frontend/frontend-design',
  'frontend/frontend-testing',
  'frontend/mobile',
  'frontend/nextjs',
  'frontend/react',
];

test('quality-warning batch A skills expose deterministic contract evidence', async () => {
  for (const skill of skills) {
    const file = path.join(root, '.agents/skills', skill, 'SKILL.md');
    const text = await readFile(file, 'utf8');
    assert.match(text, /^fixturesPath:\s+tests\/quality-warning-batch-a\.test\.mjs$/m, skill);
    assert.match(text, /^##\s+Contract\b/im, skill);
    assert.match(text, /^##\s+(Process|Steps|Workflow|Procedure|Invocation|Rules)\b/im, skill);
    assert.match(text, /^##\s+Completion\b/im, skill);
    assert.match(text, /\b(evidence|verify|validation|validated|test|fixture)\b/i, skill);
  }
});
