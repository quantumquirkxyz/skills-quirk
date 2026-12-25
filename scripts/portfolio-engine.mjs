import { createHash } from 'node:crypto';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';

const STATUSES = new Set(['eligible', 'blocked', 'in-progress', 'completed', 'stale', 'cancelled', 'unknown']);
const PRIORITY = new Set(['critical', 'high', 'medium', 'normal', 'low']);
const SEVERITY = new Set(['critical', 'high', 'medium', 'low', 'unknown']);
const ROUTES = {
  'code-error': 'code-repair-agent',
  'test-failure': 'test-diagnosis-agent',
  'ci-failure': 'ci-repair-agent',
  'merge-conflict': 'merge-conflict-agent',
  'specification-mismatch': 'replanning-agent',
  'unknown-unsafe': 'failure-analysis-agent',
};
const canonical = value => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};
export const digest = value => `sha256:${createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex')}`;

function safeScope(scope) {
  if (!Array.isArray(scope)) return [];
  return [...new Set(scope.map(String).map(value => value.replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/\/+$/, '')).filter(value => value && !value.startsWith('/') && !value.split('/').includes('..')))].sort();
}
function normalizedStatus(value) { return STATUSES.has(value) ? value : 'eligible'; }
function priorityValue(value) { return PRIORITY.has(value) ? value : 'normal'; }
function severityValue(value) { return SEVERITY.has(value) ? value : 'unknown'; }
function addUnique(...arrays) { return [...new Set(arrays.flat().filter(value => typeof value === 'string' && value))].sort(); }
function identityFor(item) { return `${item.source}\u0000${item.sourceRef}`; }
function safeId(item) { return `${item.source.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-${digest(item.sourceRef).slice(7, 19)}`; }

export function normalizeInventory(input, workItemSchema, { campaignId = null } = {}) {
  const rawItems = Array.isArray(input) ? input : input?.workItems ?? input?.items ?? [];
  if (!Array.isArray(rawItems)) throw new Error('inventory input must contain an items array');
  const items = [];
  const byIdentity = new Map();
  const duplicates = [];
  const rejected = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      rejected.push({ reason: 'item is not an object' });
      continue;
    }
    const source = String(raw.source ?? '').trim();
    const sourceRef = String(raw.sourceRef ?? '').trim();
    const title = String(raw.title ?? '').trim();
    if (!source || !sourceRef || !title) {
      rejected.push({ source, sourceRef, reason: 'source, sourceRef, and title are required' });
      continue;
    }
    const item = {
      workItemId: String(raw.workItemId ?? safeId({ source, sourceRef })),
      ...(campaignId ? { campaignId } : {}),
      source, sourceRef,
      kind: String(raw.kind ?? 'project-task'),
      title,
      priority: priorityValue(raw.priority),
      severity: severityValue(raw.severity),
      risk: severityValue(raw.risk),
      dependencies: addUnique(raw.dependencies, raw.blockedBy),
      blockedBy: addUnique(raw.blockedBy),
      scope: safeScope(raw.scope),
      acceptanceCriteria: Array.isArray(raw.acceptanceCriteria) ? raw.acceptanceCriteria.map(String) : [],
      status: normalizedStatus(raw.status),
      approvalRequired: raw.approvalRequired === true,
      approvalStatus: raw.approvalRequired === true ? (['approved', 'pending', 'denied', 'expired'].includes(raw.approvalStatus) ? raw.approvalStatus : 'pending') : 'not-required',
      ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
      ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
      provenance: Array.isArray(raw.provenance) ? raw.provenance : [{ source, sourceRef, observedAt: input?.observedAt ?? null }],
      metadata: raw.metadata && typeof raw.metadata === 'object' && !Array.isArray(raw.metadata) ? raw.metadata : {},
    };
    const errors = validateJson(workItemSchema, item);
    if (errors.length) {
      rejected.push({ workItemId: item.workItemId, reason: errors.join('; ') });
      continue;
    }
    const key = identityFor(item);
    if (byIdentity.has(key)) {
      const existing = byIdentity.get(key);
      existing.provenance = [...existing.provenance, ...item.provenance];
      existing.dependencies = addUnique(existing.dependencies, item.dependencies);
      existing.blockedBy = addUnique(existing.blockedBy, item.blockedBy);
      duplicates.push({ kept: existing.workItemId, duplicate: item.workItemId, source, sourceRef });
      continue;
    }
    byIdentity.set(key, item);
    items.push(item);
  }
  const idCounts = new Map();
  for (const item of items) idCounts.set(item.workItemId, (idCounts.get(item.workItemId) ?? 0) + 1);
  for (const [id, count] of idCounts) if (count > 1) rejected.push({ workItemId: id, reason: 'duplicate workItemId across distinct source references' });
  const uniqueItems = items.filter(item => idCounts.get(item.workItemId) === 1);
  return { workItems: uniqueItems, duplicates, rejected, observedAt: input?.observedAt ?? null, sourceDigests: input?.sourceDigests ?? {} };
}

function intersects(a, b) {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}
export function detectScopeConflicts(workItems) {
  const conflicts = [];
  for (let i = 0; i < workItems.length; i += 1) for (let j = i + 1; j < workItems.length; j += 1) {
    const left = workItems[i], right = workItems[j];
    const explicit = (left.metadata?.conflictsWith ?? []).includes(right.workItemId) || (right.metadata?.conflictsWith ?? []).includes(left.workItemId);
    const sharedScope = left.scope.some(a => right.scope.some(b => intersects(a, b)));
    const sharedMigration = left.metadata?.sharedMigration === true && right.metadata?.sharedMigration === true;
    const sharedInterface = left.metadata?.sharedInterface === true && right.metadata?.sharedInterface === true;
    if (explicit || sharedScope || sharedMigration || sharedInterface) {
      conflicts.push({
        workItemIds: [left.workItemId, right.workItemId].sort(),
        reasons: [...(explicit ? ['explicit-conflict'] : []), ...(sharedScope ? ['overlapping-scope'] : []), ...(sharedMigration ? ['shared-migration'] : []), ...(sharedInterface ? ['shared-interface'] : [])],
      });
    }
  }
  return conflicts;
}

function calculateScores(items, policy, asOf) {
  const dependents = new Map(items.map(item => [item.workItemId, 0]));
  for (const item of items) for (const dependency of item.dependencies) if (dependents.has(dependency)) dependents.set(dependency, dependents.get(dependency) + 1);
  const date = typeof asOf === 'string' ? Date.parse(asOf) : NaN;
  return new Map(items.map(item => {
    const ageDays = item.createdAt && Number.isFinite(date) ? Math.max(0, Math.floor((date - Date.parse(item.createdAt)) / 86400000)) : 0;
    const priorityPoints = policy.priorityPoints[item.priority] ?? 0;
    const kindPoints = policy.kindPoints[item.kind] ?? 0;
    const severityPoints = policy.severityPoints[item.severity] ?? 0;
    const riskPoints = policy.riskPoints[item.risk] ?? 0;
    const blockerPoints = dependents.get(item.workItemId) * policy.blockerPointsPerItem;
    const agePoints = Math.min(policy.maxAgePoints, ageDays * policy.agePointsPerDay);
    const scopePenalty = Math.min(policy.maxScopePenalty, item.scope.length * policy.scopePenaltyPerPath);
    const dependencyBonus = item.dependencies.length === 0 ? policy.dependencyReadyBonus : 0;
    const score = priorityPoints + kindPoints + severityPoints + riskPoints + blockerPoints + agePoints + dependencyBonus - scopePenalty;
    return [item.workItemId, { score, ageDays, dependents: dependents.get(item.workItemId), components: { priorityPoints, kindPoints, severityPoints, riskPoints, blockerPoints, agePoints, dependencyBonus, scopePenalty } }];
  }));
}

export function buildPortfolioQueue(inventory, { prioritizationPolicy, dependencyPolicy, queuePolicy, workQueueSchema, asOf = inventory.observedAt } = {}) {
  const items = inventory.workItems;
  const byId = new Map(items.map(item => [item.workItemId, item]));
  const scores = calculateScores(items, prioritizationPolicy, asOf);
  const dependencyReasons = new Map();
  const pending = items.filter(item => item.status === 'eligible' || item.status === 'blocked');
  for (const item of pending) {
    if (item.status !== 'eligible') dependencyReasons.set(item.workItemId, ['source-status-not-eligible']);
    if (item.approvalRequired && item.approvalStatus !== 'approved') dependencyReasons.set(item.workItemId, [...(dependencyReasons.get(item.workItemId) ?? []), 'approval-blocked']);
    for (const dep of item.dependencies) if (!byId.has(dep)) {
      dependencyReasons.set(item.workItemId, [...(dependencyReasons.get(item.workItemId) ?? []), `blocked-by-dependency:${dep}`]);
    }
  }
  const unresolved = new Set(pending.filter(item => !dependencyReasons.has(item.workItemId)).map(item => item.workItemId));
  const cycleNodes = new Set();
  const done = new Set(items.filter(item => item.status === 'completed').map(item => item.workItemId));
  const dependencyLayers = [];
  while (unresolved.size) {
    const ready = [...unresolved].filter(id => byId.get(id).dependencies.every(dep => done.has(dep)));
    if (!ready.length) {
      const visiting = [];
      const active = new Set();
      const visited = new Set();
      const visit = id => {
        if (active.has(id)) {
          const start = visiting.lastIndexOf(id);
          for (const cycleId of visiting.slice(start)) cycleNodes.add(cycleId);
          return;
        }
        if (visited.has(id)) return;
        visited.add(id);
        active.add(id);
        visiting.push(id);
        for (const dep of byId.get(id).dependencies) if (unresolved.has(dep)) visit(dep);
        visiting.pop();
        active.delete(id);
      };
      for (const id of unresolved) visit(id);
      for (const id of unresolved) {
        if (!cycleNodes.has(id)) dependencyReasons.set(id, [...(dependencyReasons.get(id) ?? []), 'blocked-by-dependency']);
      }
      break;
    }
    ready.sort((a, b) => (scores.get(b).score - scores.get(a).score) || a.localeCompare(b));
    dependencyLayers.push(ready);
    ready.forEach(id => { unresolved.delete(id); done.add(id); });
  }
  const allConflicts = detectScopeConflicts(pending.filter(item => !dependencyReasons.has(item.workItemId)));
  const conflictLookup = new Map();
  for (const conflict of allConflicts) for (const id of conflict.workItemIds) {
    if (!conflictLookup.has(id)) conflictLookup.set(id, new Set());
    for (const other of conflict.workItemIds) if (other !== id) conflictLookup.get(id).add(other);
  }
  const waves = [];
  const orderedWorkItemIds = [];
  for (const layer of dependencyLayers) {
    const remaining = [...layer];
    while (remaining.length) {
      const wave = [];
      for (const id of remaining) {
        if (wave.every(other => !conflictLookup.get(id)?.has(other))) wave.push(id);
      }
      waves.push(wave);
      orderedWorkItemIds.push(...wave);
      const selected = new Set(wave);
      for (let i = remaining.length - 1; i >= 0; i -= 1) if (selected.has(remaining[i])) remaining.splice(i, 1);
    }
  }
  for (const id of cycleNodes) dependencyReasons.set(id, [...(dependencyReasons.get(id) ?? []), 'cycle-detected']);
  const blockedWorkItemIds = items.filter(item => dependencyReasons.has(item.workItemId) || ['stale', 'cancelled', 'unknown', 'in-progress'].includes(item.status)).map(item => item.workItemId).sort();
  const scoreRows = orderedWorkItemIds.map((id, index) => ({ workItemId: id, queuePosition: index + 1, dependencyWave: waves.findIndex(wave => wave.includes(id)), ...scores.get(id) }));
  const policyDigest = digest({ prioritizationPolicy, dependencyPolicy, queuePolicy });
  const fixedPoint = digest({ items, sourceDigests: inventory.sourceDigests, policyDigest });
  const queue = {
    schemaVersion: '1.0', artifactType: 'work-queue',
    campaignId: inventory.campaignId ?? 'preview',
    queueId: `queue-${fixedPoint.slice(7, 23)}`,
    fixedPoint, orderedWorkItemIds, waves, blockedWorkItemIds,
    conflicts: allConflicts,
    status: orderedWorkItemIds.length ? 'ready' : (blockedWorkItemIds.length ? 'blocked' : 'empty'),
    policyDigest, createdAt: asOf ?? '1970-01-01T00:00:00.000Z',
  };
  const errors = validateJson(workQueueSchema, queue);
  if (errors.length) throw new Error(`work queue schema invalid: ${errors.join('; ')}`);
  return { queue, scores: scoreRows, blocked: [...dependencyReasons].map(([workItemId, reasons]) => ({ workItemId, reasons })), conflicts: allConflicts };
}

export function classifyFailure(input, recoveryPolicy) {
  const failureClass = input.failureClass;
  if (!Object.hasOwn(ROUTES, failureClass)) throw new Error(`unknown failure class: ${failureClass}`);
  const retryCount = Number.isSafeInteger(input.retryCount) && input.retryCount >= 0 ? input.retryCount : 0;
  const knownFailureExhausted = retryCount >= recoveryPolicy.recovery.maxAttemptsPerFailureClass;
  const unknown = failureClass === 'unknown-unsafe';
  const escalate = unknown || knownFailureExhausted || input.unsafe === true;
  const replan = !escalate && input.repeated === true;
  const route = escalate ? 'failure-analysis-agent' : replan ? 'replanning-agent' : ROUTES[failureClass];
  const proposedRepair = input.proposedRepair ?? (failureClass === 'test-failure'
    ? 'Diagnose failure category and preserve test strength; do not delete or weaken tests.'
    : failureClass === 'merge-conflict'
      ? 'Compare base and both sides; preserve intent and record each resolution decision.'
      : failureClass === 'specification-mismatch'
        ? 'Return to planning and update scope/acceptance provenance before implementation.'
        : 'Inspect evidence, propose a scope-bounded repair, and revalidate at the same fixed point.');
  return {
    schemaVersion:'1.0', artifactType:'failure-classification', campaignId:input.campaignId,
    workItemId:input.workItemId, attemptId:input.attemptId, failureClass,
    ...(failureClass === 'test-failure' && input.testFailureClass ? { testFailureClass: input.testFailureClass } : {}),
    fixedPoint:input.fixedPoint, evidence:input.evidence ?? [], suspectedCause:input.suspectedCause ?? 'unconfirmed',
    proposedRepair, allowedEffects:unknown ? ['read-files'] : (input.allowedEffects ?? ['read-files','run-tests']),
    retryCount, nextAction:escalate ? 'escalate; do not retry' : replan ? 'return to dependency/prioritization planning' : `request ${route}`,
    repairAgent:route, escalate,
  };
}

export function makeRepairPlan(classification) {
  const isUnknown = classification.failureClass === 'unknown-unsafe' || classification.escalate;
  return {
    schemaVersion:'1.0', artifactType:'repair-plan',
    campaignId:classification.campaignId, workItemId:classification.workItemId, attemptId:classification.attemptId,
    failureClass:classification.failureClass, fixedPoint:classification.fixedPoint,
    steps:[{ action:classification.proposedRepair, evidenceRequired:'repair diff/decision plus executed verification result at current fixed point', scope:[] }],
    allowedEffects:classification.allowedEffects,
    verification:['re-check fixed point','run relevant checks','validate the typed repair handoff'],
    status:isUnknown ? 'escalated' : classification.repairAgent === 'replanning-agent' ? 'replanning' : 'proposed',
  };
}

export function nextEligibleWork(queue, completedWorkItemIds = [], activeWorkItemIds = []) {
  const completed = new Set(completedWorkItemIds);
  const active = new Set(activeWorkItemIds);
  for (const id of queue.orderedWorkItemIds) {
    if (completed.has(id) || active.has(id)) continue;
    const itemWave = queue.waves.find(wave => wave.includes(id)) ?? [];
    return { workItemId:id, wave:itemWave, status:'eligible', deliveryWorkflow:'software-delivery', execution:'adapter-required' };
  }
  return { workItemId:null, status:queue.status === 'blocked' ? 'all-remaining-blocked' : 'no-eligible-work', execution:'none' };
}

export function acceptDeliveryResult(state, workItemId, result) {
  if (!result || typeof result !== 'object' || !result.artifactType || !result.status) throw new Error('typed delivery result is required');
  const next = structuredClone(state);
  if (result.artifactType === 'portfolio-delivery-result' && result.status === 'completed') {
    if (!result.campaignId || result.campaignId !== state.campaignId || !result.workItemId || result.workItemId !== workItemId) throw new Error('ShipArtifact identity does not match portfolio work item');
    const ship = result.shipArtifact;
    const requiredShipFields = ['schemaVersion','artifactId','traceId','operationId','producer','approvalRef'];
    if (ship?.artifactType !== 'ship-artifact' || ship.status !== 'completed' ||
        ship.campaignId !== state.campaignId || ship.workItemId !== workItemId ||
        requiredShipFields.some(field => typeof ship[field] !== 'string' || !ship[field].trim()) ||
        !ship.fixedPoint || typeof ship.fixedPoint !== 'object' || Array.isArray(ship.fixedPoint) ||
        !Array.isArray(ship.evidence) || !Array.isArray(ship.limitations) || !Array.isArray(ship.blockers) ||
        typeof result.deliveryArtifactRef !== 'string' || !result.deliveryArtifactRef.trim() ||
        typeof result.fixedPoint !== 'string' || result.fixedPoint !== digest(ship.fixedPoint)) {
      throw new Error('completed result requires a full matching completed ShipArtifact');
    }
    if (!next.completedWorkItemIds.includes(workItemId)) next.completedWorkItemIds.push(workItemId);
    next.currentWorkItemId = null;
    next.status = 'in-progress';
    next.nextAction = 'refresh inventory and select next eligible work item';
  } else {
    next.currentWorkItemId = workItemId;
    next.status = result.status === 'outcome-unknown' ? 'outcome-unknown' : 'paused';
    next.nextAction = 'classify typed non-completed delivery result before queue advancement';
  }
  return next;
}

export function createEscalationRecord({ campaignId, workItemId, reason, fixedPoint, evidence = [], attempts = [], unknownEffects = [], nextAction = 'human resolution required' }) {
  return {
    schemaVersion:'1.0', artifactType:'escalation-record', campaignId,
    escalationId:`escalation-${digest({ campaignId, workItemId, reason, fixedPoint }).slice(7, 23)}`,
    workItemId, reason, status:'open', fixedPoint, evidence, attempts, unknownEffects,
    approvals:[], nextAction, createdAt:new Date().toISOString(),
  };
}

export function reconcilePortfolioEffect(effect, observation) {
  if (!effect?.operationId || !effect?.idempotencyKey) throw new Error('effect reconciliation requires operationId and idempotencyKey');
  if (observation === 'matching') return { ...effect, state:'RECONCILED', retryAllowed:false };
  if (observation === 'divergent') return { ...effect, state:'CONFLICT', retryAllowed:false };
  return { ...effect, state:'OUTCOME_UNKNOWN', retryAllowed:false };
}
