import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  Controls,
  ReactFlow,
  type Connection,
  type EdgeMouseHandler,
  type EdgeTypes,
  type NodeChange,
  type NodeMouseHandler,
  type NodeTypes,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  AlertTriangle,
  Globe2,
  LayoutGrid,
  Plus,
  RotateCcw,
  Waypoints,
} from 'lucide-react';
import { keys } from '@/api/queryKeys';
import { useForwardsQuery } from '@/api/queries/useForwardsQuery';
import { useInboundOptions } from '@/api/queries/useInboundOptions';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import type { Forward, Node as PanelNode } from '@/generated/zod';
import type { RawInboundRow } from '@/lib/xray/inbound-form-adapter';
import { HttpUtil } from '@/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/dialog';
import { GlassCard } from '@/components/xmb/GlassCard';
import { ForwardFormDrawer } from '@/features/forwards/ForwardFormDrawer';
import {
  TopoEdge,
  type ForwardFlowEdge,
  type TopoMetricMode,
} from './TopoEdge';
import {
  TopoExternalNode,
  TopoLandingNode,
  TopoRelayNode,
  type AnyTopoFlowNode,
  type TopoInboundItem,
} from './TopoNodes';
import { TopoSideDrawer } from './TopoSideDrawer';

const NODE_TYPES: NodeTypes = {
  relay: TopoRelayNode,
  landing: TopoLandingNode,
  external: TopoExternalNode,
};

const EDGE_TYPES: EdgeTypes = {
  forward: TopoEdge,
};

interface InboundFullRow extends RawInboundRow {
  id: number;
}

function parseStreamMeta(raw: unknown): { network: string; security: string } {
  if (!raw) return { network: 'tcp', security: 'none' };
  try {
    const obj = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
      network?: string;
      security?: string;
    };
    return {
      network: obj?.network || 'tcp',
      security: obj?.security || 'none',
    };
  } catch {
    return { network: 'tcp', security: 'none' };
  }
}

function parseFlowNodePanelId(flowId: string): number | null {
  if (flowId.startsWith('relay-')) {
    const num = Number(flowId.slice('relay-'.length));
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  if (flowId.startsWith('landing-')) {
    const num = Number(flowId.slice('landing-'.length));
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  return null;
}

function isForwardAbnormal(f: Forward): boolean {
  if (!f.enable) return false;
  return f.autoDisabled || f.consecutiveFails > 0 || f.lossPct > 0;
}

export default function TopologyPage() {
  const queryClient = useQueryClient();
  const { data: nodes = [] } = useNodesQuery();
  const { data: forwards = [] } = useForwardsQuery();
  const { data: inboundOptions = [] } = useInboundOptions();

  const inboundsFullQuery = useQuery({
    queryKey: ['inbounds', 'full-list'],
    queryFn: async (): Promise<InboundFullRow[]> => {
      const msg = await HttpUtil.get<InboundFullRow[]>('/panel/api/inbounds/list', undefined, {
        silent: true,
      });
      if (!msg?.success || !Array.isArray(msg.obj)) return [];
      return msg.obj;
    },
    staleTime: 8000,
    refetchInterval: 15000,
  });

  const [groupByCountry, setGroupByCountry] = useState<boolean>(true);
  const [metricMode, setMetricMode] = useState<TopoMetricMode>('latency');
  const [onlyAbnormal, setOnlyAbnormal] = useState<boolean>(false);
  const [dragOverrides, setDragOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [measuredOverrides, setMeasuredOverrides] = useState<
    Record<string, { width: number; height: number }>
  >({});

  const [hoveredFlowNodeId, setHoveredFlowNodeId] = useState<string | null>(null);
  const [hoveredForwardId, setHoveredForwardId] = useState<number | null>(null);

  const [selectedForwardId, setSelectedForwardId] = useState<number | null>(null);
  const [selectedPanelNodeId, setSelectedPanelNodeId] = useState<number | null>(null);

  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editingForward, setEditingForward] = useState<Forward | null>(null);
  const [presetRelayNodeId, setPresetRelayNodeId] = useState<number | undefined>(undefined);
  const [presetTargetInboundId, setPresetTargetInboundId] = useState<number | undefined>(undefined);
  const [deletingForward, setDeletingForward] = useState<Forward | null>(null);

  const localMasterId = useMemo(
    () => nodes.find((n) => n.mode === 'local')?.id ?? 0,
    [nodes],
  );

  const inboundsByNodeId = useMemo(() => {
    const map = new Map<number, TopoInboundItem[]>();
    const rows = inboundsFullQuery.data ?? [];

    if (rows.length > 0) {
      for (const row of rows) {
        if (row.protocol === 'tunnel') continue;
        const nid = row.nodeId && row.nodeId > 0 ? row.nodeId : localMasterId;
        const { network, security } = parseStreamMeta(row.streamSettings);
        const list = map.get(nid) ?? [];
        list.push({
          id: row.id,
          remark: row.remark || '',
          tag: row.tag || '',
          port: row.port || 0,
          protocol: row.protocol || 'vless',
          network,
          security,
          up: row.up || 0,
          down: row.down || 0,
          enable: row.enable ?? true,
        });
        map.set(nid, list);
      }
    } else {
      for (const opt of inboundOptions) {
        if (opt.protocol === 'tunnel') continue;
        const nid = opt.nodeId && opt.nodeId > 0 ? opt.nodeId : localMasterId;
        const list = map.get(nid) ?? [];
        list.push({
          id: opt.id,
          remark: opt.remark || '',
          tag: opt.tag || '',
          port: opt.port || 0,
          protocol: opt.protocol || 'vless',
          network: 'tcp',
          security: opt.tlsFlowCapable ? 'tls' : 'none',
          up: 0,
          down: 0,
          enable: true,
        });
        map.set(nid, list);
      }
    }
    return map;
  }, [inboundsFullQuery.data, inboundOptions, localMasterId]);

  const inboundOwnerNodeMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const [nid, list] of inboundsByNodeId.entries()) {
      for (const ib of list) {
        map.set(ib.id, nid);
      }
    }
    return map;
  }, [inboundsByNodeId]);

  const visibleForwards = useMemo(
    () => (onlyAbnormal ? forwards.filter(isForwardAbnormal) : forwards),
    [forwards, onlyAbnormal],
  );

  const relayColorMap = useMemo(() => {
    const map = new Map<number, number>();
    let colorCounter = 0;
    for (const n of nodes) {
      if (n.role === 'relay' || n.role === 'both') {
        map.set(n.id, colorCounter);
        colorCounter += 1;
      }
    }
    for (const f of forwards) {
      if (!map.has(f.relayNodeId)) {
        map.set(f.relayNodeId, colorCounter);
        colorCounter += 1;
      }
    }
    return map;
  }, [nodes, forwards]);

  const { baseNodes, baseEdges } = useMemo(() => {
    const relayReferencedIds = new Set<number>();
    const landingReferencedIds = new Set<number>();
    for (const f of visibleForwards) {
      relayReferencedIds.add(f.relayNodeId);
      const targetNodeId =
        f.landingNodeId ||
        (f.targetInboundId ? inboundOwnerNodeMap.get(f.targetInboundId) : undefined);
      if (targetNodeId) landingReferencedIds.add(targetNodeId);
    }

    const relayList = nodes.filter(
      (n) => n.role === 'relay' || n.role === 'both' || relayReferencedIds.has(n.id),
    );
    const relayIdSet = new Set(relayList.map((n) => n.id));
    const landingRaw = nodes.filter(
      (n) =>
        (!relayIdSet.has(n.id) && (n.role || 'landing') === 'landing') ||
        landingReferencedIds.has(n.id),
    );

    const landingList = groupByCountry
      ? [...landingRaw].sort((a, b) => {
          const ca = (a.countryCode || 'ZZ').toUpperCase();
          const cb = (b.countryCode || 'ZZ').toUpperCase();
          if (ca !== cb) return ca.localeCompare(cb);
          return a.id - b.id;
        })
      : landingRaw;

    const countryCounts = new Map<string, number>();
    for (const n of landingList) {
      const cc = (n.countryCode || '').toUpperCase();
      countryCounts.set(cc, (countryCounts.get(cc) ?? 0) + 1);
    }

    const builtEdgesMeta: Array<{
      forward: Forward;
      sourceId: string;
      targetId: string;
      targetHandle: string;
      parallelOffsetY: number;
    }> = [];

    const externalTargets = new Map<string, { host: string; port: number; count: number }>();
    const pairCounters = new Map<string, number>();
    const pairTotals = new Map<string, number>();

    const resolvedTargets = visibleForwards.map((f) => {
      const sourceId = `relay-${f.relayNodeId}`;
      const ownerNodeId =
        (f.targetInboundId ? inboundOwnerNodeMap.get(f.targetInboundId) : undefined) ||
        f.landingNodeId;
      if (ownerNodeId && landingList.some((ln) => ln.id === ownerNodeId)) {
        const nodeIbs = inboundsByNodeId.get(ownerNodeId) ?? [];
        const hasIbHandle = Boolean(
          f.targetInboundId && nodeIbs.some((ib) => ib.id === f.targetInboundId),
        );
        return {
          forward: f,
          sourceId,
          targetId: `landing-${ownerNodeId}`,
          targetHandle: hasIbHandle ? `ib-${f.targetInboundId}` : 'landing-card',
        };
      }
      const extKey = `${f.targetHost}:${f.targetPort}`;
      const prev = externalTargets.get(extKey);
      externalTargets.set(extKey, {
        host: f.targetHost || '外部目标',
        port: f.targetPort,
        count: (prev?.count ?? 0) + 1,
      });
      return {
        forward: f,
        sourceId,
        targetId: `ext-${extKey}`,
        targetHandle: 'external-in',
      };
    });

    for (const item of resolvedTargets) {
      const pairKey = `${item.sourceId}->${item.targetId}:${item.targetHandle}`;
      pairTotals.set(pairKey, (pairTotals.get(pairKey) ?? 0) + 1);
    }

    for (const item of resolvedTargets) {
      const pairKey = `${item.sourceId}->${item.targetId}:${item.targetHandle}`;
      const idx = pairCounters.get(pairKey) ?? 0;
      pairCounters.set(pairKey, idx + 1);
      const total = pairTotals.get(pairKey) ?? 1;
      const offset = (idx - (total - 1) / 2) * 26;
      builtEdgesMeta.push({
        ...item,
        parallelOffsetY: offset,
      });
    }

    const builtNodes: AnyTopoFlowNode[] = [];
    let relayCursorY = 48;
    for (const n of relayList) {
      const flowId = `relay-${n.id}`;
      const override = dragOverrides[flowId];
      const savedX = n.topoX != null && n.topoX !== 0 ? n.topoX : null;
      const savedY = n.topoY != null && n.topoY !== 0 ? n.topoY : null;
      const pos = override ?? {
        x: savedX ?? 64,
        y: savedY ?? relayCursorY,
      };
      relayCursorY += 156;

      const nodeFwds = forwards.filter((f) => f.relayNodeId === n.id);
      let latSum = 0;
      let latCnt = 0;
      for (const f of nodeFwds) {
        if (f.enable && !f.autoDisabled && f.latencyMs > 0 && f.consecutiveFails === 0) {
          latSum += f.latencyMs;
          latCnt += 1;
        }
      }

      builtNodes.push({
        id: flowId,
        type: 'relay',
        position: pos,
        initialWidth: 256,
        initialHeight: 122,
        measured: measuredOverrides[flowId],
        selected: selectedPanelNodeId === n.id && selectedForwardId == null,
        data: {
          node: n,
          colorIndex: relayColorMap.get(n.id) ?? 0,
          forwardCount: nodeFwds.length,
          avgLatencyMs: latCnt > 0 ? Math.round(latSum / latCnt) : 0,
          highlighted: false,
          dimmed: false,
        },
      });
    }

    let landingCursorY = 48;
    const seenCountries = new Set<string>();
    for (const n of landingList) {
      const flowId = `landing-${n.id}`;
      const inbounds = inboundsByNodeId.get(n.id) ?? [];
      const cc = (n.countryCode || '').toUpperCase();
      let groupHeader: { countryCode: string; count: number } | undefined;
      if (groupByCountry && !seenCountries.has(cc)) {
        seenCountries.add(cc);
        groupHeader = {
          countryCode: cc,
          count: countryCounts.get(cc) ?? 1,
        };
      }

      const alsoInRelay = relayList.some((rn) => rn.id === n.id);
      const override = dragOverrides[flowId];
      const savedX = !alsoInRelay && n.topoX != null && n.topoX !== 0 ? n.topoX : null;
      const savedY = !alsoInRelay && n.topoY != null && n.topoY !== 0 ? n.topoY : null;
      const pos = override ?? {
        x: savedX ?? 580,
        y: savedY ?? landingCursorY,
      };
      const estimatedHeight = 112 + Math.max(1, inbounds.length) * 54 + (groupHeader ? 30 : 0);
      landingCursorY += estimatedHeight + 24;

      const incomingCount = forwards.filter(
        (f) =>
          f.landingNodeId === n.id ||
          (f.targetInboundId != null && inboundOwnerNodeMap.get(f.targetInboundId) === n.id),
      ).length;

      builtNodes.push({
        id: flowId,
        type: 'landing',
        position: pos,
        initialWidth: 292,
        initialHeight: estimatedHeight,
        measured: measuredOverrides[flowId],
        selected: selectedPanelNodeId === n.id && selectedForwardId == null,
        data: {
          node: n,
          inbounds,
          incomingForwardCount: incomingCount,
          groupHeader,
          highlighted: false,
          dimmed: false,
        },
      });
    }

    for (const [extKey, ext] of externalTargets.entries()) {
      const flowId = `ext-${extKey}`;
      const override = dragOverrides[flowId];
      builtNodes.push({
        id: flowId,
        type: 'external',
        position: override ?? { x: 580, y: landingCursorY },
        initialWidth: 240,
        initialHeight: 92,
        measured: measuredOverrides[flowId],
        data: {
          host: ext.host,
          port: ext.port,
          forwardCount: ext.count,
          highlighted: false,
          dimmed: false,
        },
      });
      landingCursorY += 116;
    }

    return { baseNodes: builtNodes, baseEdges: builtEdgesMeta };
  }, [
    nodes,
    forwards,
    visibleForwards,
    groupByCountry,
    inboundsByNodeId,
    inboundOwnerNodeMap,
    dragOverrides,
    measuredOverrides,
    relayColorMap,
    selectedPanelNodeId,
    selectedForwardId,
  ]);

  const handleSelectForward = useCallback((forwardId: number) => {
    setSelectedPanelNodeId(null);
    setSelectedForwardId(forwardId);
  }, []);

  const { flowNodes, flowEdges } = useMemo(() => {
    const hasHover = hoveredFlowNodeId != null || hoveredForwardId != null;
    const highlightedNodeIds = new Set<string>();
    const highlightedForwardIds = new Set<number>();

    if (hoveredForwardId != null) {
      for (const em of baseEdges) {
        if (em.forward.id === hoveredForwardId) {
          highlightedForwardIds.add(em.forward.id);
          highlightedNodeIds.add(em.sourceId);
          highlightedNodeIds.add(em.targetId);
        }
      }
    } else if (hoveredFlowNodeId != null) {
      highlightedNodeIds.add(hoveredFlowNodeId);
      for (const em of baseEdges) {
        if (em.sourceId === hoveredFlowNodeId || em.targetId === hoveredFlowNodeId) {
          highlightedForwardIds.add(em.forward.id);
          highlightedNodeIds.add(em.sourceId);
          highlightedNodeIds.add(em.targetId);
        }
      }
    }

    const decoratedNodes: AnyTopoFlowNode[] = baseNodes.map((fn) => {
      const isHi = highlightedNodeIds.has(fn.id);
      const isDim = hasHover && !isHi;
      if (fn.type === 'relay') {
        return {
          ...fn,
          data: { ...fn.data, highlighted: isHi, dimmed: isDim },
        };
      }
      if (fn.type === 'landing') {
        return {
          ...fn,
          data: { ...fn.data, highlighted: isHi, dimmed: isDim },
        };
      }
      return {
        ...fn,
        data: { ...fn.data, highlighted: isHi, dimmed: isDim },
      };
    });

    const decoratedEdges: ForwardFlowEdge[] = baseEdges.map((em) => {
      const isHi = highlightedForwardIds.has(em.forward.id);
      const isDim = hasHover && !isHi;
      return {
        id: `fwd-edge-${em.forward.id}`,
        type: 'forward',
        source: em.sourceId,
        sourceHandle: 'relay-out',
        target: em.targetId,
        targetHandle: em.targetHandle,
        selected: selectedForwardId === em.forward.id,
        data: {
          forward: em.forward,
          colorIndex: relayColorMap.get(em.forward.relayNodeId) ?? 0,
          metricMode,
          parallelOffsetY: em.parallelOffsetY,
          highlighted: isHi,
          dimmed: isDim,
          onSelectForward: handleSelectForward,
          onHoverForward: setHoveredForwardId,
        },
      };
    });

    return { flowNodes: decoratedNodes, flowEdges: decoratedEdges };
  }, [
    baseNodes,
    baseEdges,
    hoveredFlowNodeId,
    hoveredForwardId,
    selectedForwardId,
    relayColorMap,
    metricMode,
    handleSelectForward,
  ]);

  const handleNodesChange = useCallback((changes: NodeChange<AnyTopoFlowNode>[]) => {
    const posUpdates: Record<string, { x: number; y: number }> = {};
    let hasPosUpdate = false;
    const dimUpdates: Record<string, { width: number; height: number }> = {};
    let hasDimUpdate = false;
    for (const ch of changes) {
      if (ch.type === 'position' && ch.position) {
        posUpdates[ch.id] = ch.position;
        hasPosUpdate = true;
      } else if (
        ch.type === 'dimensions' &&
        ch.dimensions &&
        ch.dimensions.width > 0 &&
        ch.dimensions.height > 0
      ) {
        dimUpdates[ch.id] = {
          width: ch.dimensions.width,
          height: ch.dimensions.height,
        };
        hasDimUpdate = true;
      }
    }
    if (hasPosUpdate) {
      setDragOverrides((prev) => ({ ...prev, ...posUpdates }));
    }
    if (hasDimUpdate) {
      setMeasuredOverrides((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [id, dims] of Object.entries(dimUpdates)) {
          const cur = prev[id];
          if (!cur || cur.width !== dims.width || cur.height !== dims.height) {
            next[id] = dims;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, []);

  const handleNodeDragStop: OnNodeDrag<AnyTopoFlowNode> = useCallback(
    (_event, draggedNode) => {
      const panelNodeId = parseFlowNodePanelId(draggedNode.id);
      if (!panelNodeId) return;
      void HttpUtil.post(
        '/panel/api/nodes/topoPositions',
        {
          positions: [
            {
              id: panelNodeId,
              topoX: Math.round(draggedNode.position.x),
              topoY: Math.round(draggedNode.position.y),
            },
          ],
          reset: false,
        },
        { silent: true },
      ).then((msg) => {
        if (msg?.success) {
          void queryClient.invalidateQueries({ queryKey: keys.nodes.root() });
        }
      });
    },
    [queryClient],
  );

  const handleResetLayout = async () => {
    setDragOverrides({});
    const msg = await HttpUtil.post('/panel/api/nodes/topoPositions', {
      positions: [],
      reset: true,
    });
    if (msg?.success) {
      await queryClient.invalidateQueries({ queryKey: keys.nodes.root() });
    }
  };

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const relayId = conn.source.startsWith('relay-')
        ? Number(conn.source.slice('relay-'.length))
        : 0;
      if (relayId <= 0) return;

      let targetIbId: number | undefined;
      if (conn.targetHandle && conn.targetHandle.startsWith('ib-')) {
        const parsed = Number(conn.targetHandle.slice('ib-'.length));
        if (parsed > 0) targetIbId = parsed;
      } else if (conn.target.startsWith('landing-')) {
        const landingId = Number(conn.target.slice('landing-'.length));
        const firstIb = (inboundsByNodeId.get(landingId) ?? [])[0];
        if (firstIb) targetIbId = firstIb.id;
      }

      setEditingForward(null);
      setPresetRelayNodeId(relayId);
      setPresetTargetInboundId(targetIbId);
      setFormOpen(true);
    },
    [inboundsByNodeId],
  );

  const handleNodeClick: NodeMouseHandler<AnyTopoFlowNode> = useCallback((_event, clicked) => {
    const panelId = parseFlowNodePanelId(clicked.id);
    if (!panelId) return;
    setSelectedForwardId(null);
    setSelectedPanelNodeId(panelId);
  }, []);

  const handleEdgeClick: EdgeMouseHandler<ForwardFlowEdge> = useCallback((_event, edge) => {
    const fwdId = edge.data?.forward.id;
    if (!fwdId) return;
    setSelectedPanelNodeId(null);
    setSelectedForwardId(fwdId);
  }, []);

  const selectedForward = useMemo(
    () =>
      selectedForwardId != null
        ? forwards.find((f) => f.id === selectedForwardId) ?? null
        : null,
    [forwards, selectedForwardId],
  );

  const selectedNode = useMemo(
    () =>
      selectedPanelNodeId != null
        ? nodes.find((n) => n.id === selectedPanelNodeId) ?? null
        : null,
    [nodes, selectedPanelNodeId],
  );

  const selectedNodeForwards = useMemo(() => {
    if (!selectedNode) return [];
    return forwards.filter(
      (f) =>
        f.relayNodeId === selectedNode.id ||
        f.landingNodeId === selectedNode.id ||
        (f.targetInboundId != null &&
          inboundOwnerNodeMap.get(f.targetInboundId) === selectedNode.id),
    );
  }, [forwards, selectedNode, inboundOwnerNodeMap]);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.forwards.root() }),
      queryClient.invalidateQueries({ queryKey: keys.nodes.root() }),
    ]);
  };

  const handleToggleForwardEnable = async (f: Forward, enable: boolean) => {
    const msg = await HttpUtil.post(`/panel/api/forwards/setEnable/${f.id}`, { enable });
    if (msg?.success) await refreshAll();
  };

  const handleResetForwardTraffic = async (f: Forward) => {
    const msg = await HttpUtil.post(`/panel/api/forwards/resetTraffic/${f.id}`);
    if (msg?.success) await refreshAll();
  };

  const confirmDeleteForward = async () => {
    if (!deletingForward) return;
    const targetId = deletingForward.id;
    const msg = await HttpUtil.post(`/panel/api/forwards/del/${targetId}`);
    if (msg?.success) {
      setDeletingForward(null);
      if (selectedForwardId === targetId) setSelectedForwardId(null);
      await refreshAll();
    }
  };

  const abnormalCount = useMemo(
    () => forwards.filter(isForwardAbnormal).length,
    [forwards],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold text-[color:var(--xmb-text)]">节点图</h1>
            <Badge tone="purple">
              <Waypoints className="mr-1 inline h-3 w-3" />
              {forwards.length} 条线路
            </Badge>
            {abnormalCount > 0 ? (
              <Badge tone="red">{abnormalCount} 条异常</Badge>
            ) : null}
          </div>
          <p className="text-xs text-[color:var(--xmb-text-muted)]">
            从左侧中转节点右侧触点拖线到右侧落地节点的指定入站，即可创建 Xray tunnel 转发并自动同步至用户订阅
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGroupByCountry((prev) => !prev)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[10px] border px-3 text-xs font-medium transition-colors cursor-pointer ${
              groupByCountry
                ? 'border-[color:var(--xmb-inbound)] bg-[color:var(--xmb-inbound)]/12 text-[color:var(--xmb-inbound)]'
                : 'border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
            }`}
          >
            <Globe2 className="h-3.5 w-3.5" />
            按地区分组
          </button>

          <div
            className="xmb-inner inline-flex h-8 items-center p-0.5 text-xs"
            role="group"
            aria-label="切换边标签指标"
          >
            <button
              type="button"
              onClick={() => setMetricMode('latency')}
              className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                metricMode === 'latency'
                  ? 'bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text)] shadow-2xs'
                  : 'text-[color:var(--xmb-text-muted)]'
              }`}
            >
              显示延迟
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('traffic')}
              className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                metricMode === 'traffic'
                  ? 'bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text)] shadow-2xs'
                  : 'text-[color:var(--xmb-text-muted)]'
              }`}
            >
              显示流量
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOnlyAbnormal((prev) => !prev)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[10px] border px-3 text-xs font-medium transition-colors cursor-pointer ${
              onlyAbnormal
                ? 'border-[color:var(--xmb-danger)] bg-[color:var(--xmb-danger)]/12 text-[color:var(--xmb-danger)]'
                : 'border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            仅看异常
          </button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void handleResetLayout();
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置布局
          </Button>

          <Button asChild variant="secondary" size="sm">
            <Link to="/forwards">
              <LayoutGrid className="h-3.5 w-3.5" />
              列表视图
            </Link>
          </Button>

          <Button
            size="sm"
            onClick={() => {
              setEditingForward(null);
              setPresetRelayNodeId(undefined);
              setPresetTargetInboundId(undefined);
              setFormOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            新增转发
          </Button>
        </div>
      </div>

      {nodes.length === 0 ? (
        <GlassCard className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <p className="text-sm text-[color:var(--xmb-text-muted)]">
            尚未配置节点，请先前往节点页添加中转或落地机器
          </p>
          <Button asChild size="sm">
            <Link to="/nodes">前往节点管理</Link>
          </Button>
        </GlassCard>
      ) : (
        <GlassCard className="relative h-[640px] overflow-hidden p-0">
          <div className="pointer-events-none absolute left-4 top-3 z-10 flex items-center gap-2">
            <span className="rounded-full border border-[color:var(--xmb-border)] bg-[color:var(--xmb-card-solid)] px-2.5 py-0.5 text-[11px] font-medium text-[color:var(--xmb-text-muted)]">
              中转入口列
            </span>
          </div>
          <div className="pointer-events-none absolute right-4 top-3 z-10 flex items-center gap-2">
            <span className="rounded-full border border-[color:var(--xmb-border)] bg-[color:var(--xmb-card-solid)] px-2.5 py-0.5 text-[11px] font-medium text-[color:var(--xmb-text-muted)]">
              落地入站列
            </span>
          </div>

          <ReactFlow<AnyTopoFlowNode, ForwardFlowEdge>
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={handleNodesChange}
            onNodeDragStop={handleNodeDragStop}
            onConnect={handleConnect}
            onNodeClick={handleNodeClick}
            onEdgeClick={handleEdgeClick}
            onNodeMouseEnter={(_e, n) => setHoveredFlowNodeId(n.id)}
            onNodeMouseLeave={() => setHoveredFlowNodeId(null)}
            onEdgeMouseEnter={(_e, edge) => setHoveredForwardId(edge.data?.forward.id ?? null)}
            onEdgeMouseLeave={() => setHoveredForwardId(null)}
            onPaneClick={() => {
              setSelectedForwardId(null);
              setSelectedPanelNodeId(null);
            }}
            fitView
            fitViewOptions={{ padding: 0.18 }}
            minZoom={0.35}
            maxZoom={1.6}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1} color="var(--xmb-border-subtle)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </GlassCard>
      )}

      <TopoSideDrawer
        open={selectedForward != null || selectedNode != null}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedForwardId(null);
            setSelectedPanelNodeId(null);
          }
        }}
        selectedForward={selectedForward}
        selectedNode={selectedNode}
        nodeForwards={selectedNodeForwards}
        onSelectForward={handleSelectForward}
        onEditForward={(f) => {
          setEditingForward(f);
          setPresetRelayNodeId(undefined);
          setPresetTargetInboundId(undefined);
          setFormOpen(true);
        }}
        onToggleForwardEnable={(f, next) => {
          void handleToggleForwardEnable(f, next);
        }}
        onResetForwardTraffic={(f) => {
          void handleResetForwardTraffic(f);
        }}
        onDeleteForward={(f) => setDeletingForward(f)}
        onCreateForwardForNode={(n: PanelNode) => {
          setEditingForward(null);
          if (n.role === 'relay' || n.role === 'both') {
            setPresetRelayNodeId(n.id);
            setPresetTargetInboundId(undefined);
          } else {
            const firstIb = (inboundsByNodeId.get(n.id) ?? [])[0];
            setPresetRelayNodeId(undefined);
            setPresetTargetInboundId(firstIb?.id);
          }
          setFormOpen(true);
        }}
      />

      <ForwardFormDrawer
        open={formOpen}
        onOpenChange={setFormOpen}
        editingForward={editingForward}
        presetRelayNodeId={presetRelayNodeId}
        presetTargetInboundId={presetTargetInboundId}
        nodes={nodes}
        inbounds={inboundOptions}
        onSaved={(saved) => {
          setSelectedPanelNodeId(null);
          setSelectedForwardId(saved.id);
        }}
      />

      <Modal
        open={deletingForward != null}
        onOpenChange={(open) => {
          if (!open) setDeletingForward(null);
        }}
        title={`删除转发线路 :${deletingForward?.listenPort ?? ''}`}
        description="删除后将从中转节点热移除此 tunnel 入站，关联订阅将立即收回该中转节点入口。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeletingForward(null)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void confirmDeleteForward()}>
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-xs text-[color:var(--xmb-text-muted)]">
          {deletingForward
            ? `${deletingForward.relayNodeName || '中转'} :${deletingForward.listenPort} → ${deletingForward.landingNodeName || deletingForward.targetHost}`
            : ''}
        </p>
      </Modal>
    </div>
  );
}
