import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseYaml } from '../scripts/lib/config-parser.mjs';
import {
  acceptDeliveryResult, buildPortfolioQueue, classifyFailure, createEscalationRecord,
  digest, detectScopeConflicts, makeRepairPlan, nextEligibleWork, normalizeInventory,
  reconcilePortfolioEffect,
} from '../scripts/portfolio-engine.mjs';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portfolioRoot = path.join(root, 'orchestration/portfolio');
const readConfig = name => parseYaml(fs.readFileSync(path.join(portfolioRoot, name), 'utf8'));
const readSchema = name => JSON.parse(fs.readFileSync(path.join(portfolioRoot, 'schemas', name), 'utf8'));
const policies = {
  prioritizationPolicy:readConfig('prioritization-policy.yaml'),
  dependencyPolicy:readConfig('dependency-policy.yaml'),
  queuePolicy:readConfig('queue-policy.yaml'),
  workQueueSchema:readSchema('work-queue.schema.json'),
};
const workItemSchema = readSchema('work-item.schema.json');

test('portfolio supervisor cannot invoke delivery workers or shipping skills directly', () => {
  const role = JSON.parse(fs.readFileSync(path.join(root, 'orchestration/roles/portfolio-supervisor.yaml'), 'utf8'));
  assert.deepEqual(role.allowedSkills, ['agent-orchestration', 'work-item-router']);
  for (const skill of ['implement', 'review-fix-loop', 'ship-subissue']) {
    assert.equal(role.allowedSkills.includes(skill), false);
  }
  assert.ok(role.forbiddenTools.includes('spawn-agent'));
  assert.ok(role.forbiddenTools.includes('push'));
});
const recoveryPolicy = readConfig('recovery-policy.yaml');
const now = '2026-12-22T12:00:00.000Z';
const item = (id, overrides = {}) => ({
  workItemId:id, source:'github-issue', sourceRef:`https://example.test/issues/${id}`,
  kind:'feature', title:`Work ${id}`, priority:'normal', severity:'unknown',
  dependencies:[], blockedBy:[], scope:[`src/${id}`], acceptanceCriteria:[],
  status:'eligible', provenance:[{source:'fixture',ref:id}], ...overrides,
});
function plan(items) {
  const inventory = { campaignId:'test-campaign', observedAt:now, workItems:items, sourceDigests:{} };
  return buildPortfolioQueue(inventory, { ...policies, asOf:now });
}

test('inventory normalization supplies stable IDs, provenance and deduplicates source references', () => {
  const normalized = normalizeInventory({ observedAt:now, workItems:[
    { source:'github-issue', sourceRef:'https://example.test/issues/7', title:'Fix', kind:'bug' },
    { source:'github-issue', sourceRef:'https://example.test/issues/7', title:'Duplicate', kind:'bug', provenance:[{source:'second-snapshot'}] },
    { source:'project-task', sourceRef:'task-7', title:'Project item', scope:['../escape'] },
  ] }, workItemSchema, { campaignId:'c1' });
  assert.equal(normalized.workItems.length, 2);
  assert.equal(normalized.duplicates.length, 1);
  assert.equal(normalized.workItems[0].provenance.length, 2);
  assert.match(normalized.workItems[0].workItemId, /^github-issue-/);
  assert.deepEqual(normalized.workItems[1].scope, []);
  assert.deepEqual(normalized.rejected, []);
});

test('invalid inventory records are rejected and cross-reference ID collisions do not survive', () => {
  const normalized = normalizeInventory({ workItems:[
    { source:'x', sourceRef:'1', title:'A', workItemId:'same' },
    { source:'x', sourceRef:'2', title:'B', workItemId:'same' },
    { source:'', sourceRef:'3', title:'Missing source' },
  ] }, workItemSchema);
  assert.equal(normalized.workItems.length, 0);
  assert.equal(normalized.rejected.length, 2);
});

test('deterministic priority puts critical security and high-impact blockers ahead', () => {
  const items = [
    item('ordinary'),
    item('security', { kind:'security', priority:'critical', severity:'critical', risk:'high' }),
    item('blocker', { kind:'bug', priority:'high' }),
    item('dependent-a', { dependencies:['blocker'] }),
    item('dependent-b', { dependencies:['blocker'] }),
  ];
  const first = plan(items);
  const again = plan(items);
  assert.deepEqual(first.queue, again.queue);
  assert.equal(first.queue.orderedWorkItemIds[0], 'security');
  assert.ok(first.scores.find(row => row.workItemId === 'blocker').score > first.scores.find(row => row.workItemId === 'ordinary').score);
  assert.equal(first.scores.find(row => row.workItemId === 'blocker').dependents, 2);
});

test('dependencies form waves and become ready only after prerequisite completion', () => {
  const result = plan([
    item('base'),
    item('child', { dependencies:['base'] }),
    item('grandchild', { dependencies:['child'] }),
  ]);
  assert.deepEqual(result.queue.waves, [['base'], ['child'], ['grandchild']]);
  const blocked = plan([item('child', { dependencies:['missing'] })]);
  assert.equal(blocked.queue.orderedWorkItemIds.length, 0);
  assert.match(blocked.blocked[0].reasons.join(','), /blocked-by-dependency/);
  const completedBase = item('base', { status:'completed' });
  assert.deepEqual(plan([completedBase, item('child', { dependencies:['base'] })]).queue.orderedWorkItemIds, ['child']);
});

test('dependency cycles and downstream blocked work are never selected', () => {
  const result = plan([
    item('a', { dependencies:['b'] }), item('b', { dependencies:['a'] }),
    item('downstream', { dependencies:['a'] }),
  ]);
  assert.deepEqual(result.queue.orderedWorkItemIds, []);
  assert.equal(result.blocked.find(entry => entry.workItemId === 'a').reasons.includes('cycle-detected'), true);
  assert.equal(result.blocked.find(entry => entry.workItemId === 'b').reasons.includes('cycle-detected'), true);
  assert.equal(result.blocked.find(entry => entry.workItemId === 'downstream').reasons.includes('cycle-detected'), false);
});

test('scope conflicts serialize work and only disjoint items share a wave', () => {
  const items = [
    item('same-parent', { scope:['src/auth'] }),
    item('nested', { scope:['src/auth/token'] }),
    item('independent', { scope:['docs/guide'] }),
  ];
  assert.equal(detectScopeConflicts(items).length, 1);
  const result = plan(items);
  assert.deepEqual(result.queue.waves, [['independent','nested'], ['same-parent']]);
  assert.equal(result.conflicts[0].reasons.includes('overlapping-scope'), true);
});

test('approval-pending, stale, in-progress and cancelled items are excluded', () => {
  const result = plan([
    item('approval', { approvalRequired:true, approvalStatus:'pending' }),
    item('stale', { status:'stale' }), item('owned', { status:'in-progress' }),
    item('cancelled', { status:'cancelled' }), item('ready'),
  ]);
  assert.deepEqual(result.queue.orderedWorkItemIds, ['ready']);
  assert.ok(result.queue.blockedWorkItemIds.includes('approval'));
  assert.ok(result.queue.blockedWorkItemIds.includes('stale'));
});

test('next selection is sequential and does not reselect completed or active work', () => {
  const queue = plan([item('a'), item('b')]).queue;
  const selected = nextEligibleWork(queue);
  assert.equal(selected.workItemId, queue.orderedWorkItemIds[0]);
  assert.notEqual(nextEligibleWork(queue, [], [selected.workItemId]).workItemId, selected.workItemId);
  assert.equal(nextEligibleWork(queue, queue.orderedWorkItemIds).workItemId, null);
});

test('known failures route to specialized repair agents and specification mismatch replans', () => {
  for (const [failureClass, route] of [
    ['code-error','code-repair-agent'], ['test-failure','test-diagnosis-agent'],
    ['ci-failure','ci-repair-agent'], ['merge-conflict','merge-conflict-agent'],
    ['specification-mismatch','replanning-agent'],
  ]) {
    const result = classifyFailure({ campaignId:'c1', workItemId:'w1', attemptId:'a1', fixedPoint:digest('fixed'), failureClass }, recoveryPolicy);
    assert.equal(result.repairAgent, route);
    assert.equal(result.escalate, false);
    assert.equal(validateJson(readSchema('failure-classification.schema.json'), result).length, 0);
  }
  const testFailure = classifyFailure({ campaignId:'c1', workItemId:'w1', attemptId:'a1', fixedPoint:digest('fixed'), failureClass:'test-failure' }, recoveryPolicy);
  assert.match(testFailure.proposedRepair, /do not delete or weaken/);
  assert.equal(makeRepairPlan(testFailure).status, 'proposed');
});

test('repeated, exhausted, unsafe and unknown outcomes fail closed to escalation', () => {
  const repeated = classifyFailure({ campaignId:'c1', workItemId:'w1', attemptId:'a1', fixedPoint:digest('fixed'), failureClass:'code-error', repeated:true }, recoveryPolicy);
  assert.equal(repeated.repairAgent, 'replanning-agent');
  const exhausted = classifyFailure({ campaignId:'c1', workItemId:'w1', attemptId:'a1', fixedPoint:digest('fixed'), failureClass:'ci-failure', retryCount:2 }, recoveryPolicy);
  assert.equal(exhausted.escalate, true);
  assert.equal(classifyFailure({ campaignId:'c1', workItemId:'w1', attemptId:'a1', fixedPoint:digest('fixed'), failureClass:'unknown-unsafe' }, recoveryPolicy).repairAgent, 'failure-analysis-agent');
  assert.equal(reconcilePortfolioEffect({ operationId:'op', idempotencyKey:'key' }, 'ambiguous').retryAllowed, false);
  assert.equal(reconcilePortfolioEffect({ operationId:'op', idempotencyKey:'key' }, 'matching').state, 'RECONCILED');
  assert.equal(reconcilePortfolioEffect({ operationId:'op', idempotencyKey:'key' }, 'divergent').state, 'CONFLICT');
});

test('completed delivery advances only on matching typed result and refuses duplicate effects', () => {
  const state = {
    campaignId:'c1', status:'in-progress', currentWorkItemId:'w1', completedWorkItemIds:[],
    nextAction:'wait', unknownEffects:[],
  };
  assert.throws(() => acceptDeliveryResult(state, 'w1', { status:'completed' }), /typed delivery result/);
  assert.throws(() => acceptDeliveryResult(state, 'w1', { artifactType:'portfolio-delivery-result', status:'completed', campaignId:'c2', workItemId:'w1' }), /identity/);
  const shallow = {
    artifactType:'portfolio-delivery-result', status:'completed', campaignId:'c1', workItemId:'w1',
    deliveryArtifactRef:'ship.json', fixedPoint:digest('x'), evidence:[], nextAction:'advance',
    shipArtifact:{ artifactType:'ship-artifact', status:'completed', campaignId:'c1', workItemId:'w1' },
  };
  assert.throws(() => acceptDeliveryResult(state, 'w1', shallow), /full matching completed ShipArtifact/);
  const shipArtifact = {
    schemaVersion:'1.0', artifactType:'ship-artifact', artifactId:'ship-1',
    campaignId:'c1', workItemId:'w1', traceId:'trace-1', operationId:'operation-1',
    status:'completed', producer:'ship-subissue', fixedPoint:{ digest:digest('x') },
    approvalRef:'approval-1', evidence:[], limitations:[], blockers:[],
  };
  const completed = acceptDeliveryResult(state, 'w1', {
    ...shallow,
    fixedPoint:digest(shipArtifact.fixedPoint),
    shipArtifact,
  });
  assert.deepEqual(completed.completedWorkItemIds, ['w1']);
  assert.throws(() => acceptDeliveryResult(state, 'w1', {
    ...shallow, shipArtifact, fixedPoint:digest('different-fixed-point'),
  }), /full matching completed ShipArtifact/);
  const paused = acceptDeliveryResult(state, 'w1', {
    artifactType:'portfolio-delivery-result', status:'outcome-unknown', campaignId:'c1', workItemId:'w1',
    deliveryArtifactRef:'unknown.json', fixedPoint:digest('x'), evidence:[], nextAction:'reconcile',
  });
  assert.equal(paused.status, 'outcome-unknown');
  assert.equal(paused.completedWorkItemIds.length, 0);
});

test('portfolio advance verifies the referenced ShipArtifact and confines its path', () => {
  const campaignId = `portfolio-ship-ref-${process.pid}-${Date.now()}`;
  const campaignDir = path.join(root, 'artifacts/portfolio', campaignId);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-ship-ref-'));
  const inputFile = path.join(scratch, 'input.json');
  const resultFile = path.join(scratch, 'result.json');
  const run = (...args) => spawnSync(process.execPath, ['scripts/quirk-portfolio.mjs', ...args], { cwd:root, encoding:'utf8' });
  try {
    fs.writeFileSync(inputFile, JSON.stringify({ observedAt:now, workItems:[item('work-1')] }));
    const planned = run('plan', '--input', inputFile, '--write', '--campaign', campaignId);
    assert.equal(planned.status, 0, planned.stderr);
    fs.mkdirSync(path.join(campaignDir, 'delivery'), { recursive:true });
    const shipArtifact = {
      schemaVersion:'1.0', artifactType:'ship-artifact', artifactId:'ship-1',
      campaignId, workItemId:'work-1', traceId:'trace-1', operationId:'operation-1',
      status:'completed', producer:'ship-subissue', fixedPoint:{ headSha:'abc123' },
      approvalRef:'approval-1', evidence:[], limitations:[], blockers:[],
    };
    fs.writeFileSync(path.join(campaignDir, 'delivery/ship.json'), JSON.stringify(shipArtifact));
    const result = {
      schemaVersion:'1.0', artifactType:'portfolio-delivery-result', campaignId,
      workItemId:'work-1', status:'completed', deliveryArtifactRef:'delivery/ship.json',
      fixedPoint:digest(shipArtifact.fixedPoint), evidence:[], nextAction:'advance', shipArtifact,
    };
    fs.writeFileSync(resultFile, JSON.stringify({ ...result, deliveryArtifactRef:'../outside.json' }));
    const traversal = run('advance', '--campaign', campaignId, '--work-item', 'work-1', '--result', resultFile);
    assert.notEqual(traversal.status, 0);
    assert.match(traversal.stderr, /escapes campaign directory/);
    fs.writeFileSync(resultFile, JSON.stringify({ ...result, shipArtifact:{ ...shipArtifact, artifactId:'different' } }));
    const mismatch = run('advance', '--campaign', campaignId, '--work-item', 'work-1', '--result', resultFile);
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /differs from deliveryArtifactRef/);
    const stateFile = path.join(campaignDir, 'state.json');
    const currentState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    currentState.fixedPoint = result.fixedPoint;
    fs.writeFileSync(stateFile, JSON.stringify(currentState));
    fs.writeFileSync(resultFile, JSON.stringify(result));
    const accepted = run('advance', '--campaign', campaignId, '--work-item', 'work-1', '--result', resultFile);
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(JSON.parse(accepted.stdout).acceptedStatus, 'completed');
  } finally {
    fs.rmSync(campaignDir, { recursive:true, force:true });
    fs.rmSync(scratch, { recursive:true, force:true });
    const parent = path.dirname(campaignDir);
    if (fs.existsSync(parent) && fs.readdirSync(parent).length === 0) fs.rmdirSync(parent);
  }
});

test('portfolio advance rejects an old terminal result after the campaign fixed point changes', () => {
  const campaignId = `portfolio-stale-${process.pid}-${Date.now()}`;
  const campaignDir = path.join(root, 'artifacts/portfolio', campaignId);
  const inputFile = path.join(root, 'artifacts/portfolio', `${campaignId}.input.json`);
  const resultFile = path.join(root, 'artifacts/portfolio', `${campaignId}.result.json`);
  const run = (...args) => spawnSync(process.execPath, ['scripts/quirk-portfolio.mjs', ...args], { cwd:root, encoding:'utf8' });
  fs.mkdirSync(path.dirname(inputFile), { recursive:true });
  fs.writeFileSync(inputFile, JSON.stringify({ observedAt:now, workItems:[item('work-1')] }));
  try {
    assert.equal(run('plan','--input',inputFile,'--write','--campaign',campaignId).status, 0);
    const stateFile = path.join(campaignDir, 'state.json');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const oldResult = { schemaVersion:'1.0', artifactType:'portfolio-delivery-result', campaignId, workItemId:'work-1', status:'blocked', deliveryArtifactRef:'old.json', fixedPoint:state.fixedPoint, evidence:[], nextAction:'advance' };
    fs.writeFileSync(resultFile, JSON.stringify(oldResult));
    state.fixedPoint = digest('new-campaign-fixed-point');
    fs.writeFileSync(stateFile, JSON.stringify(state));
    const rejected = run('advance','--campaign',campaignId,'--work-item','work-1','--result',resultFile);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /stale fixed point/);
  } finally {
    fs.rmSync(campaignDir, { recursive:true, force:true });
    fs.rmSync(inputFile, { force:true });
    fs.rmSync(resultFile, { force:true });
  }
});

test('escalation records preserve evidence and meet the dead-letter schema', () => {
  const record = createEscalationRecord({
    campaignId:'c1', workItemId:'w1', reason:'unknown remote outcome', fixedPoint:digest('x'),
    evidence:[{ ref:'log-1' }], attempts:[{ attemptId:'a1' }],
    unknownEffects:[{ effectId:'e1', operationId:'o1' }],
  });
  assert.equal(validateJson(readSchema('escalation-record.schema.json'), record).length, 0);
  assert.equal(record.status, 'open');
  assert.equal(record.unknownEffects.length, 1);
});

test('CLI preview is read-only and explicitly reports absent external collection', () => {
  const result = spawnSync(process.execPath, ['scripts/quirk-portfolio.mjs','preview','--json'], { cwd:root, encoding:'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.preview, true);
  assert.equal(output.noExternalAgents, true);
  assert.equal(output.inventory.workItems.length, 0);
  assert.match(output.inventory.inventoryLimitations[0], /were not queried/);
});

test('campaign checkpoint is durable and resume never reruns or selects the active item', () => {
  const campaignId = `portfolio-test-${process.pid}-${Date.now()}`;
  const campaignDir = path.join(root, 'artifacts/portfolio', campaignId);
  const inputFile = path.join(root, 'artifacts/portfolio', `${campaignId}.input.json`);
  const run = (...args) => spawnSync(process.execPath, ['scripts/quirk-portfolio.mjs', ...args], { cwd:root, encoding:'utf8' });
  fs.mkdirSync(path.dirname(inputFile), { recursive:true });
  fs.writeFileSync(inputFile, JSON.stringify({ observedAt:now, workItems:[item('first'), item('second')] }));
  try {
    const planned = run('plan','--input',inputFile,'--write','--campaign',campaignId,'--json');
    assert.equal(planned.status, 0, planned.stderr);
    const state = JSON.parse(fs.readFileSync(path.join(campaignDir, 'state.json'), 'utf8'));
    assert.equal(state.status, 'planned');
    assert.ok(fs.existsSync(path.join(campaignDir, state.inventoryRef)));
    assert.ok(fs.existsSync(path.join(campaignDir, state.queueRef)));
    const resumed = run('resume','--campaign',campaignId,'--json');
    assert.equal(resumed.status, 0, resumed.stderr);
    assert.equal(JSON.parse(resumed.stdout).next.workItemId, JSON.parse(fs.readFileSync(path.join(campaignDir, state.queueRef), 'utf8')).orderedWorkItemIds[0]);
    assert.equal(JSON.parse(resumed.stdout).sideEffectsExecuted, false);
  } finally {
    fs.rmSync(campaignDir, { recursive:true, force:true });
    fs.rmSync(inputFile, { force:true });
  }
});

test('CLI failure classification persists a dead-letter record after bounded retries', () => {
  const campaignId = `portfolio-test-${process.pid}-${Date.now()}`;
  const campaignDir = path.join(root, 'artifacts/portfolio', campaignId);
  const inputFile = path.join(root, 'artifacts/portfolio', `${campaignId}.input.json`);
  const run = (...args) => spawnSync(process.execPath, ['scripts/quirk-portfolio.mjs', ...args], { cwd:root, encoding:'utf8' });
  fs.mkdirSync(path.dirname(inputFile), { recursive:true });
  fs.writeFileSync(inputFile, JSON.stringify({ observedAt:now, workItems:[item('w1')] }));
  try {
    const planned = run('plan','--input',inputFile,'--write','--campaign',campaignId,'--json');
    assert.equal(planned.status, 0, planned.stderr);
    const classified = run('classify','--campaign',campaignId,'--work-item','w1','--attempt','attempt-3','--fixed-point',digest('point'),'--failure-class','ci-failure','--retry-count','2','--json');
    assert.equal(classified.status, 0, classified.stderr);
    const output = JSON.parse(classified.stdout);
    assert.equal(output.classification.escalate, true);
    assert.ok(output.escalation);
    const state = JSON.parse(fs.readFileSync(path.join(campaignDir, 'state.json'), 'utf8'));
    assert.equal(state.status, 'escalated');
    assert.equal(state.escalations.length, 1);
    assert.equal(state.attempts.length, 1);
    assert.equal(state.repairs.length, 1);
  } finally {
    fs.rmSync(campaignDir, { recursive:true, force:true });
    fs.rmSync(inputFile, { force:true });
  }
});
