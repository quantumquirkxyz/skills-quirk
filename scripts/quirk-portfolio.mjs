#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from './lib/config-parser.mjs';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';
import { requireWorkflowMode, workflowMode } from './workflow-mode.mjs';
import { buildPortfolioQueue, createEscalationRecord, digest, makeRepairPlan, classifyFailure, nextEligibleWork, normalizeInventory, reconcilePortfolioEffect } from './portfolio-engine.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portfolioRoot = path.join(root, 'artifacts/portfolio');
const schemaRoot = path.join(root, 'orchestration/portfolio/schemas');
const schema = name => JSON.parse(fs.readFileSync(path.join(schemaRoot, name), 'utf8'));
const config = name => parseYaml(fs.readFileSync(path.join(root, 'orchestration/portfolio', name), 'utf8'));
const usage = `Usage:
  node scripts/quirk-portfolio.mjs inventory [--input snapshot.json] [--write --campaign ID] [--json]
  node scripts/quirk-portfolio.mjs plan|queue|preview [--input snapshot.json] [--write --campaign ID] [--json]
  node scripts/quirk-portfolio.mjs status|resume|escalations --campaign ID [--json]
  node scripts/quirk-portfolio.mjs reconcile --campaign ID --effect EFFECT_ID --observation matching|divergent|ambiguous [--json]
  node scripts/quirk-portfolio.mjs advance --campaign ID --work-item ID --result terminal.json [--json]
  node scripts/quirk-portfolio.mjs classify --campaign ID --work-item ID --attempt ID --fixed-point sha256:... --failure-class CLASS [--retry-count N] [--json]

Input is a supplied JSON snapshot containing { observedAt?, workItems: [...] }.
No network, agent, GitHub, branch, PR, merge, release, or deployment effects run here.`;
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function parseArgs(args) {
  const command = args.shift();
  const options = {};
  while (args.length) {
    const key = args.shift();
    if (key === '--write' || key === '--json') {
      if (options[key]) throw new Error(`duplicate option ${key}`);
      options[key] = true;
      continue;
    }
    if (!['--input','--campaign','--effect','--observation','--work-item','--result','--attempt','--fixed-point','--failure-class','--retry-count','--test-failure-class','--mode'].includes(key) || !args.length || args[0].startsWith('--')) throw new Error(`invalid option or missing value: ${key}`);
    if (options[key]) throw new Error(`duplicate option ${key}`);
    options[key] = args.shift();
  }
  return { command, options };
}
function print(value, jsonMode) {
  process.stdout.write(jsonMode ? `${JSON.stringify(value, null, 2)}\n` : `${JSON.stringify(value, null, 2)}\n`);
}
function readInput(file) {
  if (!file) return { observedAt:null, workItems:[], sourceDigests:{}, inventoryLimitations:['External repositories and trackers were not queried; pass a provenance-bearing snapshot with --input.'] };
  const value = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('snapshot root must be a JSON object');
  return value;
}
function collect(input, campaignId) {
  const inventory = normalizeInventory(input, schema('work-item.schema.json'), { campaignId });
  inventory.campaignId = campaignId ?? 'preview';
  inventory.sourceDigests = { ...(input.sourceDigests ?? {}), input: digest(input) };
  inventory.inventoryId = `inventory-${digest({ workItems:inventory.workItems, sourceDigests:inventory.sourceDigests }).slice(7, 23)}`;
  inventory.status = inventory.rejected.length ? 'partial' : 'complete';
  if (!input.workItems?.length) inventory.inventoryLimitations = input.inventoryLimitations ?? ['External repositories and trackers were not queried; pass a provenance-bearing snapshot with --input.'];
  return inventory;
}
function planFor(input, campaignId = null) {
  const inventory = collect(input, campaignId);
  const planned = buildPortfolioQueue(inventory, {
    prioritizationPolicy:config('prioritization-policy.yaml'),
    dependencyPolicy:config('dependency-policy.yaml'),
    queuePolicy:config('queue-policy.yaml'),
    workQueueSchema:schema('work-queue.schema.json'),
  });
  return { inventory, ...planned };
}
function campaignDir(campaignId) {
  if (!safeId.test(campaignId) || campaignId === '.' || campaignId === '..') throw new Error('invalid campaign id');
  const directory = path.resolve(portfolioRoot, campaignId);
  if (!directory.startsWith(`${path.resolve(portfolioRoot)}${path.sep}`)) throw new Error('campaign path escapes portfolio root');
  return directory;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function writeImmutable(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive:true });
  const content = `${JSON.stringify(value, null, 2)}\n`;
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, 'utf8') === content) return;
    throw new Error(`immutable portfolio artifact differs: ${path.relative(root, file)}`);
  }
  fs.writeFileSync(file, content, { flag:'wx' });
}
function writeState(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag:'wx' });
  fs.renameSync(temporary, file);
}
function persistPlan(planned, campaignId) {
  const directory = campaignDir(campaignId);
  fs.mkdirSync(directory, { recursive:true });
  const inventoryRef = `inventory/${planned.inventory.inventoryId}.json`;
  const queueRef = `queue/${planned.queue.queueId}.json`;
  writeImmutable(path.join(directory, inventoryRef), planned.inventory);
  writeImmutable(path.join(directory, queueRef), planned.queue);
  const stateFile = path.join(directory, 'state.json');
  const timestamp = new Date().toISOString();
  let state;
  if (fs.existsSync(stateFile)) {
    state = readJson(stateFile);
    if (state.campaignId !== campaignId) throw new Error('campaign state identity mismatch');
    if (state.fixedPoint !== planned.queue.fixedPoint && state.status !== 'planned') {
      state.status = 'stale';
      state.nextAction = 'reconcile current work and obtain an updated inventory before replanning';
    } else {
      state.inventoryRef = inventoryRef;
      state.queueRef = queueRef;
      state.fixedPoint = planned.queue.fixedPoint;
      state.status = planned.queue.status === 'ready' ? 'planned' : 'blocked';
      state.nextAction = planned.queue.status === 'ready' ? 'review queue and explicitly hand the next item to a runtime adapter' : 'resolve blocked items or provide a refreshed inventory';
    }
    state.updatedAt = timestamp;
  } else {
    state = {
      schemaVersion:'1.0', artifactType:'portfolio-state', campaignId,
      status:planned.queue.status === 'ready' ? 'planned' : 'blocked',
      inventoryRef, queueRef, currentWorkItemId:null, completedWorkItemIds:[],
      failedWorkItemIds:[], blockedWorkItemIds:planned.queue.blockedWorkItemIds,
      attempts:[], repairs:[], escalations:[], approvals:[], fixedPoint:planned.queue.fixedPoint,
      artifacts:[inventoryRef, queueRef], unknownEffects:[],
      nextAction:planned.queue.status === 'ready' ? 'review queue and explicitly hand the next item to a runtime adapter' : 'resolve blocked items or provide a refreshed inventory',
      metrics:{ inventoryCount:planned.inventory.workItems.length, eligibleCount:planned.queue.orderedWorkItemIds.length, blockedCount:planned.queue.blockedWorkItemIds.length },
      createdAt:timestamp, updatedAt:timestamp,
    };
  }
  const errors = validateJson(schema('portfolio-state.schema.json'), state);
  if (errors.length) throw new Error(`portfolio state schema invalid: ${errors.join('; ')}`);
  writeState(stateFile, state);
  return { directory, inventoryRef, queueRef, state };
}
function loadState(campaignId) {
  const directory = campaignDir(campaignId);
  const state = readJson(path.join(directory, 'state.json'));
  const errors = validateJson(schema('portfolio-state.schema.json'), state);
  if (errors.length) throw new Error(`portfolio state schema invalid: ${errors.join('; ')}`);
  return { directory, state };
}
function loadQueue(directory, state) {
  if (!state.queueRef) throw new Error('portfolio state has no queueRef');
  const queue = readJson(path.resolve(directory, state.queueRef));
  const errors = validateJson(schema('work-queue.schema.json'), queue);
  if (errors.length) throw new Error(`work queue schema invalid: ${errors.join('; ')}`);
  return queue;
}
function sourceReport() {
  const inventory = config('work-inventory.yaml');
  return { inventoryId:inventory.inventoryId, collectionMode:inventory.collectionMode, sources:inventory.sources, networkAccess:false, sourceRecordsCollected:0, limitation:'Pass supplied snapshots via --input; no source connector is operational.' };
}
function main(args) {
  if (!args.length || args.includes('--help')) { process.stdout.write(`${usage}\n`); return; }
  const { command, options } = parseArgs(args);
  const mode = workflowMode(options['--mode']);
  if (['inventory','plan','queue','preview'].includes(command)) {
    if (options['--write'] && !options['--campaign']) throw new Error('--write requires --campaign ID');
    if (!options['--write'] && options['--campaign']) throw new Error('--campaign requires --write for planning commands');
    const input = readInput(options['--input']);
    const planned = planFor(input, options['--campaign'] ?? null);
    if (command === 'inventory') {
      const output = { ...planned.inventory, configuredSources:sourceReport(), readOnly:!options['--write'] };
      if (options['--write']) {
        requireWorkflowMode(mode, 'portfolio', 'portfolio inventory writes');
        output.persisted = persistPlan(planned, options['--campaign']);
      }
      print(output, options['--json']);
      return;
    }
    if (options['--write']) {
      requireWorkflowMode(mode, 'portfolio', 'portfolio state writes');
      planned.persisted = persistPlan(planned, options['--campaign']);
    }
    if (command === 'preview') {
      print({ ...planned, mode, preview:true, noExternalAgents:true, noRemoteEffects:true, next:nextEligibleWork(planned.queue), supervisorRole:'portfolio-supervisor' }, options['--json']);
      return;
    }
    if (command === 'queue') print({ queue:planned.queue, decisions:planned.scores, blocked:planned.blocked, conflicts:planned.conflicts, ...(planned.persisted ? { persisted:planned.persisted } : {}) }, options['--json']);
    else print({ inventory:planned.inventory, queue:planned.queue, decisions:planned.scores, blocked:planned.blocked, conflicts:planned.conflicts, ...(planned.persisted ? { persisted:planned.persisted } : {}) }, options['--json']);
    return;
  }
  const campaignId = options['--campaign'];
  if (!campaignId) throw new Error(`${command} requires --campaign ID`);
  requireWorkflowMode(mode, 'portfolio', `portfolio ${command}`);
  const { directory, state } = loadState(campaignId);
  if (command === 'status') { print(state, options['--json']); return; }
  if (command === 'resume') {
    const queue = loadQueue(directory, state);
    const next = state.unknownEffects.length ? { workItemId:null, status:'outcome-unknown', execution:'reconcile-before-retry' } : nextEligibleWork(queue, state.completedWorkItemIds, state.currentWorkItemId ? [state.currentWorkItemId] : []);
    print({ campaignId, state:state.status, fixedPoint:state.fixedPoint, next, execution:'adapter-required', sideEffectsExecuted:false }, options['--json']);
    return;
  }
  if (command === 'advance') {
    const workItemId = options['--work-item'];
    const resultFile = options['--result'];
    if (!workItemId || !resultFile || Object.keys(options).some(key => !['--campaign','--work-item','--result','--json'].includes(key))) throw new Error('advance requires --campaign, --work-item, and --result');
    const result = readJson(path.resolve(resultFile));
    const errors = validateJson(schema('delivery-terminal-result.schema.json'), result);
    if (errors.length) throw new Error(`delivery terminal result invalid: ${errors.join('; ')}`);
    if (result.campaignId !== campaignId || result.workItemId !== workItemId) throw new Error('delivery terminal result identity mismatch');
    if (result.status === 'completed' && (
      result.shipArtifact?.artifactType !== 'ship-artifact' || result.shipArtifact.status !== 'completed' ||
      result.shipArtifact.campaignId !== campaignId || result.shipArtifact.workItemId !== workItemId
    )) throw new Error('completed result requires a matching completed ShipArtifact payload');
    if (result.status === 'completed') {
      const shipErrors = validateJson(readJson(path.join(root, 'schema/ship-artifact.schema.json')), result.shipArtifact);
      if (shipErrors.length) throw new Error(`ShipArtifact invalid: ${shipErrors.join('; ')}`);
      if (result.fixedPoint !== digest(result.shipArtifact.fixedPoint)) throw new Error('terminal result fixed point does not match ShipArtifact');
      if (path.isAbsolute(result.deliveryArtifactRef)) throw new Error('deliveryArtifactRef must be campaign-relative');
      const campaignRoot = fs.realpathSync(directory);
      const referencedPath = path.resolve(directory, result.deliveryArtifactRef);
      if (referencedPath !== campaignRoot && !referencedPath.startsWith(`${campaignRoot}${path.sep}`)) {
        throw new Error('deliveryArtifactRef escapes campaign directory');
      }
      const realReference = fs.realpathSync(referencedPath);
      if (realReference !== campaignRoot && !realReference.startsWith(`${campaignRoot}${path.sep}`)) {
        throw new Error('deliveryArtifactRef symlink escapes campaign directory');
      }
      const referencedArtifact = readJson(realReference);
      const referenceErrors = validateJson(readJson(path.join(root, 'schema/ship-artifact.schema.json')), referencedArtifact);
      if (referenceErrors.length) throw new Error(`referenced ShipArtifact invalid: ${referenceErrors.join('; ')}`);
      if (digest(referencedArtifact) !== digest(result.shipArtifact)) {
        throw new Error('embedded ShipArtifact differs from deliveryArtifactRef');
      }
    }
    if (state.completedWorkItemIds.includes(workItemId)) throw new Error('work item is already complete; duplicate advance refused');
    const inventory = readJson(path.resolve(directory, state.inventoryRef));
    const item = inventory.workItems.find(candidate => candidate.workItemId === workItemId);
    if (!item) throw new Error('work item is not present in the persisted inventory');
    item.status = result.status === 'completed' ? 'completed' : result.status === 'stale' ? 'stale' : result.status === 'cancelled' ? 'cancelled' : result.status === 'outcome-unknown' ? 'unknown' : 'blocked';
    const planned = planFor({ observedAt:inventory.observedAt, workItems:inventory.workItems, sourceDigests:inventory.sourceDigests }, campaignId);
    const persisted = persistPlan(planned, campaignId);
    const nextState = persisted.state;
    if (result.status === 'completed') nextState.completedWorkItemIds = [...new Set([...state.completedWorkItemIds, workItemId])];
    else {
      nextState.currentWorkItemId = workItemId;
      nextState.status = result.status === 'outcome-unknown' ? 'outcome-unknown' : result.status === 'needs-approval' ? 'paused' : 'blocked';
      nextState.nextAction = result.nextAction || 'classify the non-completed delivery result before advancing';
      if (result.status === 'outcome-unknown' && result.unknownEffects?.length) nextState.unknownEffects.push(...result.unknownEffects);
    }
    nextState.updatedAt = new Date().toISOString();
    writeState(path.join(directory, 'state.json'), nextState);
    const next = result.status === 'completed' ? nextEligibleWork(planned.queue, nextState.completedWorkItemIds) : { workItemId:null, status:nextState.status, execution:'paused-before-next-item' };
    print({ campaignId, workItemId, acceptedStatus:result.status, queueAdvanced:result.status === 'completed', next, sideEffectsExecuted:false }, options['--json']);
    return;
  }
  if (command === 'classify') {
    const workItemId = options['--work-item'], attemptId = options['--attempt'];
    const fixedPoint = options['--fixed-point'], failureClass = options['--failure-class'];
    if (!workItemId || !attemptId || !fixedPoint || !failureClass) throw new Error('classify requires --work-item, --attempt, --fixed-point, and --failure-class');
    const retryCount = Number(options['--retry-count'] ?? '0');
    if (!Number.isSafeInteger(retryCount) || retryCount < 0) throw new Error('--retry-count must be a non-negative integer');
    const classification = classifyFailure({ campaignId, workItemId, attemptId, fixedPoint, failureClass, retryCount, testFailureClass:options['--test-failure-class'] }, config('recovery-policy.yaml'));
    const classificationErrors = validateJson(schema('failure-classification.schema.json'), classification);
    if (classificationErrors.length) throw new Error(`failure classification invalid: ${classificationErrors.join('; ')}`);
    const repairPlan = makeRepairPlan(classification);
    const repairErrors = validateJson(schema('repair-plan.schema.json'), repairPlan);
    if (repairErrors.length) throw new Error(`repair plan invalid: ${repairErrors.join('; ')}`);
    const attemptRef = `attempts/${attemptId}.classification.json`;
    const repairRef = `repairs/${attemptId}.json`;
    writeImmutable(path.join(directory, attemptRef), classification);
    writeImmutable(path.join(directory, repairRef), repairPlan);
    if (!state.attempts.some(attempt => attempt.attemptId === attemptId)) state.attempts.push({ attemptId, workItemId, status:classification.escalate ? 'escalated' : 'failed', classificationRef:attemptRef, fixedPoint, retryCount });
    if (!state.repairs.some(repair => repair.attemptId === attemptId)) state.repairs.push({ attemptId, workItemId, repairPlanRef:repairRef, status:repairPlan.status });
    state.artifacts = [...new Set([...state.artifacts, attemptRef, repairRef])];
    let escalation = null;
    if (classification.escalate) {
      escalation = createEscalationRecord({ campaignId, workItemId, reason:`${failureClass} exhausted or unsafe`, fixedPoint, evidence:classification.evidence, attempts:[{ attemptId, retryCount }], nextAction:classification.nextAction });
      const escalationErrors = validateJson(schema('escalation-record.schema.json'), escalation);
      if (escalationErrors.length) throw new Error(`escalation record invalid: ${escalationErrors.join('; ')}`);
      const ref = `escalations/${escalation.escalationId}.json`;
      writeImmutable(path.join(directory, ref), escalation);
      if (!state.escalations.includes(ref)) state.escalations.push(ref);
      state.status = 'escalated';
      state.currentWorkItemId = workItemId;
      state.nextAction = 'human resolution required; item is dead-lettered';
      state.updatedAt = new Date().toISOString();
      writeState(path.join(directory, 'state.json'), state);
    }
    print({ classification, repairPlan, escalation, execution:'not-run' }, options['--json']);
    return;
  }
  if (command === 'reconcile') {
    const effectId = options['--effect'];
    const observation = options['--observation'];
    if (!effectId || !['matching','divergent','ambiguous'].includes(observation)) throw new Error('reconcile requires --effect ID and --observation matching|divergent|ambiguous');
    const effect = state.unknownEffects.find(item => item.effectId === effectId || item.operationId === effectId);
    if (!effect) { print({ campaignId, effectId, status:'not-found', remoteCalls:0 }, options['--json']); return; }
    const result = reconcilePortfolioEffect(effect, observation);
    if (result.state === 'RECONCILED') state.unknownEffects = state.unknownEffects.filter(item => item !== effect);
    else if (result.state === 'CONFLICT') state.status = 'escalated';
    state.updatedAt = new Date().toISOString();
    state.nextAction = result.state === 'RECONCILED' ? 'resume only after refreshing fixed point' : 'human reconciliation required; no retry permitted';
    writeState(path.join(directory, 'state.json'), state);
    print({ campaignId, effect:result, remoteCalls:0 }, options['--json']);
    return;
  }
  if (command === 'escalations') {
    const records = state.escalations.map(ref => readJson(path.resolve(directory, ref)));
    print({ campaignId, escalations:records }, options['--json']);
    return;
  }
  throw new Error(`unknown command: ${command}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { process.stderr.write(`${error.message}\n${usage}\n`); process.exitCode = 1; }
}
