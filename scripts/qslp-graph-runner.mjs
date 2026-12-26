import { workflowMode } from './workflow-mode.mjs';

export function graphWaves(graph) {
  if (!graph || typeof graph !== 'object' || typeof graph.graphId !== 'string' || !graph.graphId.trim()) {
    throw new Error('QSLP_GRAPH_INVALID: graphId is required');
  }
  if (!Array.isArray(graph.nodes)) throw new Error(`QSLP_GRAPH_INVALID: nodes must be an array (${graph.graphId})`);
  for (const node of graph.nodes) {
    if (!node || typeof node.nodeId !== 'string' || !node.nodeId.trim()) {
      throw new Error(`QSLP_GRAPH_INVALID_NODE: ${graph.graphId}`);
    }
  }
  const nodes = new Map(graph.nodes.map(node => [node.nodeId, node]));
  if (nodes.size !== graph.nodes.length) throw new Error(`QSLP_GRAPH_DUPLICATE_NODE: ${graph.graphId}`);
  for (const node of graph.nodes) {
    if (node.dependencies !== undefined && (!Array.isArray(node.dependencies) ||
        node.dependencies.some(dep => typeof dep !== 'string' || !dep.trim()))) {
      throw new Error(`QSLP_GRAPH_INVALID_DEPENDENCIES: ${node.nodeId}`);
    }
    const dependencies = node.dependencies ?? [];
    if (new Set(dependencies).size !== dependencies.length) {
      throw new Error(`QSLP_GRAPH_DUPLICATE_DEPENDENCY: ${node.nodeId}`);
    }
    for (const dependency of dependencies) {
      if (dependency === node.nodeId) throw new Error(`QSLP_GRAPH_SELF_DEPENDENCY: ${node.nodeId}`);
      if (!nodes.has(dependency)) throw new Error(`QSLP_GRAPH_MISSING_DEPENDENCY: ${node.nodeId} -> ${dependency}`);
    }
  }
  const remaining = new Set(nodes.keys()); const waves = [];
  while (remaining.size) {
    const ready = [...remaining].filter(id => (nodes.get(id).dependencies ?? []).every(dep => !remaining.has(dep)));
    if (!ready.length) throw new Error(`QSLP_GRAPH_CYCLE: ${graph.graphId}`);
    waves.push(ready); ready.forEach(id => remaining.delete(id));
  }
  return waves;
}

/**
 * Handlers receive a cooperative AbortSignal. JavaScript cannot preempt a handler
 * that ignores it; handlers must stop work and side effects after cancellation.
 */
export async function runGraph(graph, handlers = {}, {
  concurrency = 2,
  conditions = {},
  conditionEvaluator,
  executionBudget = 100,
  nodeTimeoutMs = 30_000,
  signal,
  optIn = false,
} = {}) {
  if (graph.executionMode === 'experimental-opt-in' && (optIn !== true || workflowMode() !== 'graph')) {
    return { graphId: graph.graphId, status: 'blocked', waves: [], results: [{ status: 'blocked', reason: 'EXPERIMENTAL_WORKFLOW_REQUIRES_OPT_IN' }] };
  }
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error('QSLP_GRAPH_INVALID_CONCURRENCY: concurrency must be a positive integer');
  }
  if (!(executionBudget === Number.POSITIVE_INFINITY || (Number.isSafeInteger(executionBudget) && executionBudget >= 0))) {
    throw new Error('QSLP_GRAPH_INVALID_BUDGET: executionBudget must be a non-negative integer');
  }
  if (!(nodeTimeoutMs === Number.POSITIVE_INFINITY || (Number.isFinite(nodeTimeoutMs) && nodeTimeoutMs > 0))) {
    throw new Error('QSLP_GRAPH_INVALID_TIMEOUT: nodeTimeoutMs must be a positive number');
  }
  const waves = graphWaves(graph); const results = [];
  let executions = 0;
  const cancellationResult = nodeId => ({
    graphId: graph.graphId,
    status: 'cancelled',
    waves,
    results: [...results, { nodeId, status: 'cancelled', reason: 'ABORTED' }],
  });
  const executeNode = async node => {
    const capability = node.capability ?? node.workflowNode;
    const handler = handlers[capability];
    if (!handler) return { nodeId: node.nodeId, status: 'blocked', reason: 'UNSUPPORTED_CAPABILITY' };
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    let timer;
    let onAbort;
    try {
      const task = Promise.resolve().then(() => controller.signal.aborted
        ? { nodeId: node.nodeId, status: 'cancelled', reason: 'ABORTED' }
        : handler(node, { signal: controller.signal }));
      const races = [task];
      if (nodeTimeoutMs !== Number.POSITIVE_INFINITY) {
        races.push(new Promise(resolve => {
            timer = setTimeout(() => {
              controller.abort(new Error('node timeout'));
              resolve({ nodeId: node.nodeId, status: 'timeout', reason: 'NODE_TIMEOUT' });
            }, nodeTimeoutMs);
        }));
      }
      if (signal) {
        races.push(new Promise(resolve => {
          onAbort = () => {
            controller.abort(signal.reason);
            resolve({ nodeId: node.nodeId, status: 'cancelled', reason: 'ABORTED' });
          };
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        }));
      }
      const value = await Promise.race(races);
      return value?.status ? value : { nodeId: node.nodeId, status: 'succeeded', value };
    } catch (error) {
      return { nodeId: node.nodeId, status: 'failed', reason: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      signal?.removeEventListener('abort', abort);
    }
  };
  for (const node of graph.nodes) {
    if (node.condition === undefined) continue;
    if (typeof node.condition !== 'string' || !node.condition.trim()) {
      throw new Error(`QSLP_GRAPH_INVALID_CONDITION: ${node.nodeId}`);
    }
    if (typeof conditionEvaluator !== 'function' && !Object.hasOwn(conditions, node.condition)) {
      return {
        graphId: graph.graphId,
        status: 'blocked',
        waves,
        results: [{ nodeId: node.nodeId, status: 'blocked', reason: 'UNSUPPORTED_CONDITION', condition: node.condition }],
      };
    }
  }
  for (const wave of waves) {
    if (signal?.aborted) return cancellationResult(wave[0]);
    const runnable = [];
    for (const nodeId of wave) {
      const node = graph.nodes.find(item => item.nodeId === nodeId);
      if (node.condition === undefined) {
        runnable.push(nodeId);
        continue;
      }
      let enabled;
      try {
        const value = conditionEvaluator
          ? await conditionEvaluator(node.condition, node, results)
          : conditions[node.condition];
        if (typeof value !== 'boolean') {
          return { graphId: graph.graphId, status: 'blocked', waves, results: [
            ...results,
            { nodeId, status: 'blocked', reason: 'INVALID_CONDITION_RESULT', condition: node.condition },
          ] };
        }
        enabled = value;
      } catch (error) {
        return { graphId: graph.graphId, status: 'blocked', waves, results: [
          ...results,
          { nodeId, status: 'failed', reason: error.message, condition: node.condition },
        ] };
      }
      if (enabled) runnable.push(nodeId);
      else results.push({ nodeId, status: 'skipped', reason: 'CONDITION_FALSE', condition: node.condition });
    }
    const queue = runnable;
    while (queue.length) {
      if (signal?.aborted) return cancellationResult(queue[0]);
      const available = executionBudget - executions;
      if (available <= 0) {
        return {
          graphId: graph.graphId,
          status: 'blocked',
          waves,
          results: [...results, { nodeId: queue[0], status: 'budget-exhausted', reason: 'EXECUTION_BUDGET_EXHAUSTED' }],
        };
      }
      const batch = queue.splice(0, Math.min(concurrency, available));
      executions += batch.length;
      const batchResults = await Promise.all(batch.map(nodeId =>
        executeNode(graph.nodes.find(item => item.nodeId === nodeId))));
      results.push(...batchResults);
      if (batchResults.some(result => result.status === 'cancelled')) {
        return { graphId: graph.graphId, status: 'cancelled', waves, results };
      }
      if (batchResults.some(result => result.status !== 'succeeded')) return { graphId: graph.graphId, status: 'blocked', waves, results };
    }
  }
  return { graphId: graph.graphId, status: 'succeeded', waves, results };
}
