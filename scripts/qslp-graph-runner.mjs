export function graphWaves(graph) {
  const nodes = new Map(graph.nodes.map(node => [node.nodeId, node]));
  const remaining = new Set(nodes.keys()); const waves = [];
  while (remaining.size) {
    const ready = [...remaining].filter(id => (nodes.get(id).dependencies ?? []).every(dep => !remaining.has(dep)));
    if (!ready.length) throw new Error(`QSLP_GRAPH_CYCLE: ${graph.graphId}`);
    waves.push(ready); ready.forEach(id => remaining.delete(id));
  }
  return waves;
}

export async function runGraph(graph, handlers = {}, { concurrency = 2 } = {}) {
  const waves = graphWaves(graph); const results = []; const completed = new Set();
  for (const wave of waves) {
    const queue = [...wave];
    while (queue.length) {
      const batch = queue.splice(0, Math.max(1, concurrency));
      const batchResults = await Promise.all(batch.map(async nodeId => {
        const node = graph.nodes.find(item => item.nodeId === nodeId);
        const handler = handlers[node.capability];
        if (!handler) return { nodeId, status: 'blocked', reason: 'UNSUPPORTED_CAPABILITY' };
        try { const value = await handler(node); return { nodeId, status: 'completed', value }; } catch (error) { return { nodeId, status: 'failed', reason: error.message }; }
      }));
      results.push(...batchResults);
      for (const result of batchResults) if (result.status === 'completed') completed.add(result.nodeId);
      if (batchResults.some(result => result.status !== 'completed')) return { graphId: graph.graphId, status: 'blocked', waves, results };
    }
  }
  return { graphId: graph.graphId, status: 'completed', waves, results };
}
