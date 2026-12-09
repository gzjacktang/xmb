import type { Forward, Node as PanelNode } from '@/generated/zod';

export type NodeDagTier = 'entry' | 'relay' | 'landing' | 'direct';

export interface DagExternalTarget {
  key: string;
  host: string;
  port: number;
  forwardCount: number;
}

export interface DagColumn {
  index: number;
  title: string;
  nodes: PanelNode[];
  externals: DagExternalTarget[];
}

export interface NodeDagPlacement {
  node: PanelNode;
  tier: NodeDagTier;
  column: number;
  outgoingCount: number;
  incomingCount: number;
}

export interface ResolvedForwardHop {
  forward: Forward;
  sourceNodeId: number;
  targetNodeId: number;
  externalKey: string | null;
}

export interface NodeDagLayoutResult {
  columns: DagColumn[];
  directNodes: PanelNode[];
  placements: Map<number, NodeDagPlacement>;
  resolvedHops: ResolvedForwardHop[];
}

export function sortDagPanelNodes(list: PanelNode[], groupByCountry = false): PanelNode[] {
  return [...list].sort((a, b) => {
    if (groupByCountry) {
      const ca = (a.countryCode || 'ZZ').toUpperCase();
      const cb = (b.countryCode || 'ZZ').toUpperCase();
      if (ca !== cb) return ca.localeCompare(cb);
    }
    if ((a.sortOrder || 0) !== (b.sortOrder || 0)) {
      return (a.sortOrder || 0) - (b.sortOrder || 0);
    }
    return a.id - b.id;
  });
}

export function computeNodeDagLayout(
  nodes: PanelNode[],
  forwards: Forward[],
  inboundOwnerNodeMap?: Map<number, number>,
  groupByCountry = false,
): NodeDagLayoutResult {
  const nodeById = new Map<number, PanelNode>();
  for (const n of nodes) {
    nodeById.set(n.id, n);
  }
  const forwardById = new Map<number, Forward>();
  for (const f of forwards) {
    forwardById.set(f.id, f);
  }

  const outNeighbors = new Map<number, Set<number>>();
  const inNeighbors = new Map<number, Set<number>>();
  const outFwdCount = new Map<number, number>();
  const inFwdCount = new Map<number, number>();
  for (const n of nodes) {
    outNeighbors.set(n.id, new Set<number>());
    inNeighbors.set(n.id, new Set<number>());
    outFwdCount.set(n.id, 0);
    inFwdCount.set(n.id, 0);
  }

  const externalMap = new Map<string, DagExternalTarget>();
  const resolvedHops: ResolvedForwardHop[] = [];

  for (const f of forwards) {
    const srcId = f.relayNodeId;
    const hasSrc = nodeById.has(srcId);
    let dstId = 0;

    if (f.targetForwardId && f.targetForwardId > 0) {
      const tf = forwardById.get(f.targetForwardId);
      dstId = tf?.relayNodeId ?? f.landingNodeId ?? 0;
    } else if (f.targetInboundId && f.targetInboundId > 0) {
      dstId = inboundOwnerNodeMap?.get(f.targetInboundId) ?? f.landingNodeId ?? 0;
    } else if (f.landingNodeId && nodeById.has(f.landingNodeId)) {
      dstId = f.landingNodeId;
    }

    const hasDst = dstId > 0 && nodeById.has(dstId);
    if (hasSrc) {
      outFwdCount.set(srcId, (outFwdCount.get(srcId) ?? 0) + 1);
    }
    if (hasDst) {
      inFwdCount.set(dstId, (inFwdCount.get(dstId) ?? 0) + 1);
      if (hasSrc && srcId !== dstId) {
        outNeighbors.get(srcId)!.add(dstId);
        inNeighbors.get(dstId)!.add(srcId);
      }
      resolvedHops.push({
        forward: f,
        sourceNodeId: srcId,
        targetNodeId: dstId,
        externalKey: null,
      });
    } else {
      const host = f.targetHost || '外部目标';
      const extKey = `${host}:${f.targetPort}`;
      const existingExt = externalMap.get(extKey);
      if (existingExt) {
        existingExt.forwardCount += 1;
      } else {
        externalMap.set(extKey, {
          key: extKey,
          host,
          port: f.targetPort,
          forwardCount: 1,
        });
      }
      resolvedHops.push({
        forward: f,
        sourceNodeId: srcId,
        targetNodeId: 0,
        externalKey: extKey,
      });
    }
  }

  const connectedNodes: PanelNode[] = [];
  const directNodesRaw: PanelNode[] = [];

  for (const n of nodes) {
    const outCnt = outFwdCount.get(n.id) ?? 0;
    const inCnt = inFwdCount.get(n.id) ?? 0;
    if (outCnt === 0 && inCnt === 0) {
      directNodesRaw.push(n);
    } else {
      connectedNodes.push(n);
    }
  }

  const depth = new Map<number, number>();
  const remInDeg = new Map<number, number>();
  for (const n of connectedNodes) {
    depth.set(n.id, 0);
    remInDeg.set(n.id, inNeighbors.get(n.id)?.size ?? 0);
  }

  const placed = new Set<number>();
  const queue: number[] = [];
  for (const n of connectedNodes) {
    if ((remInDeg.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
    }
  }

  while (placed.size < connectedNodes.length) {
    if (queue.length === 0) {
      let bestId = -1;
      let bestScore = -Infinity;
      let bestRemIn = Infinity;
      for (const n of connectedNodes) {
        if (placed.has(n.id)) continue;
        const rIn = remInDeg.get(n.id) ?? 0;
        const score = (outFwdCount.get(n.id) ?? 0) - (inFwdCount.get(n.id) ?? 0);
        if (rIn < bestRemIn || (rIn === bestRemIn && score > bestScore)) {
          bestRemIn = rIn;
          bestScore = score;
          bestId = n.id;
        }
      }
      if (bestId < 0) break;
      queue.push(bestId);
    }

    const u = queue.shift()!;
    if (placed.has(u)) continue;
    placed.add(u);
    const uDepth = depth.get(u) ?? 0;

    for (const v of outNeighbors.get(u) ?? []) {
      if (placed.has(v)) continue;
      const prevDepth = depth.get(v) ?? 0;
      if (uDepth + 1 > prevDepth) {
        depth.set(v, uDepth + 1);
      }
      const nextRem = (remInDeg.get(v) ?? 1) - 1;
      remInDeg.set(v, nextRem);
      if (nextRem <= 0) {
        queue.push(v);
      }
    }
  }

  let maxRelayDepth = 0;
  const rawTier = new Map<number, NodeDagTier>();
  const rawCol = new Map<number, number>();

  for (const n of connectedNodes) {
    const hasIn = (inNeighbors.get(n.id)?.size ?? 0) > 0;
    const hasOut = (outFwdCount.get(n.id) ?? 0) > 0;
    if (!hasIn && hasOut) {
      rawTier.set(n.id, 'entry');
      rawCol.set(n.id, 0);
    } else if (hasIn && hasOut) {
      const d = Math.max(1, depth.get(n.id) ?? 1);
      rawTier.set(n.id, 'relay');
      rawCol.set(n.id, d);
      if (d > maxRelayDepth) {
        maxRelayDepth = d;
      }
    } else {
      rawTier.set(n.id, 'landing');
    }
  }

  const terminalCol = maxRelayDepth + 1;
  for (const n of connectedNodes) {
    if (rawTier.get(n.id) === 'landing') {
      rawCol.set(n.id, terminalCol);
    }
  }

  const externals = Array.from(externalMap.values());
  const usedRawColsSet = new Set<number>();
  for (const c of rawCol.values()) {
    usedRawColsSet.add(c);
  }
  if (externals.length > 0) {
    usedRawColsSet.add(terminalCol);
  }
  const sortedRawCols = Array.from(usedRawColsSet).sort((a, b) => a - b);
  const normalizedColMap = new Map<number, number>();
  sortedRawCols.forEach((rc, idx) => normalizedColMap.set(rc, idx));

  const placements = new Map<number, NodeDagPlacement>();
  const colBuckets = new Map<number, PanelNode[]>();
  for (let i = 0; i < sortedRawCols.length; i += 1) {
    colBuckets.set(i, []);
  }

  for (const n of connectedNodes) {
    const tier = rawTier.get(n.id) ?? 'entry';
    const normCol = normalizedColMap.get(rawCol.get(n.id) ?? 0) ?? 0;
    colBuckets.get(normCol)!.push(n);
    placements.set(n.id, {
      node: n,
      tier,
      column: normCol,
      outgoingCount: outFwdCount.get(n.id) ?? 0,
      incomingCount: inFwdCount.get(n.id) ?? 0,
    });
  }

  const directNodes = sortDagPanelNodes(directNodesRaw, groupByCountry);
  for (const n of directNodes) {
    placements.set(n.id, {
      node: n,
      tier: 'direct',
      column: -1,
      outgoingCount: 0,
      incomingCount: 0,
    });
  }

  const normTerminalCol = normalizedColMap.get(terminalCol) ?? Math.max(0, sortedRawCols.length - 1);
  const totalCols = sortedRawCols.length;
  const relayColTotal = Math.max(0, totalCols - 2);

  const columns: DagColumn[] = sortedRawCols.map((_, idx) => {
    let title = '中继列';
    if (idx === 0) {
      title = totalCols === 1 ? '转发节点列' : '入口列';
    } else if (idx === totalCols - 1) {
      title = '终点落地列';
    } else if (relayColTotal > 1) {
      title = `中继列 ${idx}`;
    }
    return {
      index: idx,
      title,
      nodes: sortDagPanelNodes(colBuckets.get(idx) ?? [], groupByCountry),
      externals: idx === normTerminalCol ? externals : [],
    };
  });

  return {
    columns,
    directNodes,
    placements,
    resolvedHops,
  };
}
