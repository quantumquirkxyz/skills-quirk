import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const root = repositoryRoot(import.meta.url);
const skillPath = path.join(root, '.agents/skills/routing/qslp-autopilot/SKILL.md');
const fixturePath = path.join(root, 'evals/behavioral/qslp-autopilot.json');
const commonSchemaPath = path.join(root, 'schemas/qslp/qslp-common.schema.json');
const campaignSchemaPath = path.join(root, 'schemas/qslp/qslp-campaign.schema.json');

test('QSLP guardrails are available in the compacted prefix', () => {
  const source = fs.readFileSync(skillPath, 'utf8');
  const prefix = source.split(/\r?\n/).slice(0, 195).join('\n');

  assert.match(source, /^version: 15$/m);
  assert.match(prefix, /^## Guardrails$/m);
  assert.match(prefix, /This high-trust Skill is not exposed over MCP/);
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

test('QSLP directs an agent-led per-skill update and gated release lifecycle', () => {
  const source = fs.readFileSync(skillPath, 'utf8');
  const referencePaths = [
    'references/research-and-review.md',
    'references/agent-graph.md',
    'references/work-items-and-release.md',
    'references/campaign-and-evidence.md',
    'references/recovery-and-resume.md',
    'references/profiles-and-scope.md',
  ];
  const references = referencePaths.map((reference) => {
    const referencePath = path.join(path.dirname(skillPath), reference);
    assert.ok(fs.existsSync(referencePath), `${reference} exists`);
    return fs.readFileSync(referencePath, 'utf8');
  }).join('\n');
  const contract = `${source}\n${references}`;

  assert.match(source, /^## Process$/m);
  assert.match(source, /Invocation is an execution request/);
  assert.match(source, /invocation immediately starts the campaign unless an explicit evaluate-all objective or blocker is supplied/);
  const invocation = source.match(/^## Invocation\s+[\s\S]*?(?=^##\s|$)/m)?.[0] ?? '';
  assert.doesNotMatch(invocation, /\bCLI\b|\brunner\b|scripts\/qslp(?:\/|\s)|--write|\badapter\b/i);
  assert.match(source, /## First Action/);
  assert.match(source, /assess every Skill/);
  assert.match(source, /Research current practice/);
  assert.match(source, /skill-graph-engineering/);
  assert.match(source, /subagent-swarm/);
  assert.match(source, /Create work items and branches/);
  assert.match(source, /Publish, review, and ship/);
  assert.match(source, /Synchronize and release/);
  assert.match(contract, /checkpoint and block implementation/);
  assert.match(contract, /Do not group unrelated Skill updates into a mega-issue/);
  assert.match(contract, /one narrow commit per independently reviewable logical change/);
  assert.match(contract, /Return `COMPLETED` only when/);
  assert.match(contract, /state: COMPLETED` and `status: COMPLETE`/);
  assert.match(source, /^maxIterations: 512$/m);
  for (const reference of referencePaths) {
    assert.match(source, new RegExp(reference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(contract, /publish-open-pr/);
  assert.match(contract, /ship-subissue/);
  assert.match(contract, /release-management/);
  assert.match(contract, /research-dossier\.schema\.json/);

  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const commonSchema = JSON.parse(fs.readFileSync(commonSchemaPath, 'utf8'));
  const campaignSchema = JSON.parse(fs.readFileSync(campaignSchemaPath, 'utf8'));
  assert.equal(fixture.skillVersion, '15');
  assert.equal(fixture.fixtureVersion, '6');
  assert.match(fixture.context[0], /agent Skill/);
  assert.equal(fixture.artifactCases.length, 8);
  assert.equal(fixture.artifactCases[0].expectedOutput.campaignStarted, true);
  assert.deepEqual(fixture.cites.slice(-4), ['QSLP-AUTOPILOT-5', 'QSLP-AUTOPILOT-6', 'QSLP-AUTOPILOT-7', 'QSLP-AUTOPILOT-8']);
  const clauseIds = new Set([...source.matchAll(/^  - id: (QSLP-AUTOPILOT-\d+)$/gm)].map((match) => match[1]));
  const validStatuses = new Set(commonSchema.$defs.status.enum);
  const validStates = new Set(commonSchema.$defs.state.enum);
  const artifactType = campaignSchema.allOf
    .map((entry) => entry.properties?.artifactType?.const)
    .find(Boolean);
  assert.equal(artifactType, 'qslp-campaign');
  for (const testCase of fixture.artifactCases) {
    assert.ok(clauseIds.has(testCase.clauseId), `${testCase.name} refers to a declared clause`);
    assert.ok(validStatuses.has(testCase.expectedOutput.status), `${testCase.name} uses a schema status`);
    if (testCase.expectedOutput.state) {
      assert.ok(validStates.has(testCase.expectedOutput.state), `${testCase.name} uses a schema state`);
    }
  }
  assert.doesNotMatch(JSON.stringify(fixture), /scripts\/qslp|--write|shell wrapper|adapter/i);
});
