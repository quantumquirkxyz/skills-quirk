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

export async function runGraph(graph, handlers = {}, { concurrency = 2, conditions = {}, conditionEvaluator } = {}) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error('QSLP_GRAPH_INVALID_CONCURRENCY: concurrency must be a positive integer');
  }
  const waves = graphWaves(graph); const results = [];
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
      const batch = queue.splice(0, Math.max(1, concurrency));
      const batchResults = await Promise.all(batch.map(async nodeId => {
        const node = graph.nodes.find(item => item.nodeId === nodeId);
        const handler = handlers[node.capability];
        if (!handler) return { nodeId, status: 'blocked', reason: 'UNSUPPORTED_CAPABILITY' };
        try { const value = await handler(node); return { nodeId, status: 'succeeded', value }; } catch (error) { return { nodeId, status: 'failed', reason: error instanceof Error ? error.message : String(error) }; }
      }));
      results.push(...batchResults);
      if (batchResults.some(result => result.status !== 'succeeded')) return { graphId: graph.graphId, status: 'blocked', waves, results };
    }
  }
  return { graphId: graph.graphId, status: 'succeeded', waves, results };
}
