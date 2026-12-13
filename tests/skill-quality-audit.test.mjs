import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSkillText } from '../scripts/skill-quality-audit.mjs';

const valid = `---\nname: sample\ncategory: foundation\ndescription: A useful skill.\ncapabilities: [one]\noutputs: artifact\nsideEffects: []\ndependencies: []\nstopCondition: Done.\nrisk: low\ntrustTier: "1"\nevaluators: [behavioral]\nfixturesPath: fixtures/sample.json\n---\n## Contract\nInput and output.\n## Process\n1. Work.\n## Completion\nVerify evidence and validation.`;

test('quality audit accepts a complete skill contract', () => {
  const result = auditSkillText(valid, '.agents/skills/foundation/sample/SKILL.md');
  assert.equal(result.findings.length, 0);
  assert.equal(result.score, 100);
});

test('quality audit reports missing contract fields and evidence', () => {
  const result = auditSkillText('---\nname: broken\n---\n# Broken', '.agents/skills/foundation/broken/SKILL.md');
  assert.ok(result.findings.some((finding) => finding.code === 'missing-field'));
  assert.ok(result.findings.some((finding) => finding.code === 'missing-evidence-language'));
});

test('quality audit rejects hidden-reasoning instructions as a warning', () => {
  const result = auditSkillText(`${valid}\nShow chain-of-thought.`, '.agents/skills/foundation/sample/SKILL.md');
  assert.ok(result.findings.some((finding) => finding.code === 'unsafe-reasoning-request'));
});
