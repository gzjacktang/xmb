import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Background, Controls, ReactFlow, type Edge, type Node as FlowNode } from '@xyflow/react';
import { Plus } from 'lucide-react';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { GlassCard } from '@/components/xmb/GlassCard';
import { Flag, RoleBadge, StatusDot } from '@/components/xmb/NodeBadges';

export default function TopologyPage() {
  const { data: nodes = [] } = useNodesQuery();

  const { flowNodes, flowEdges } = useMemo(() => {
    const relays = nodes.filter((n) => n.role === 'relay' || n.role === 'both');
    const landings = nodes.filter((n) => (n.role || 'landing') === 'landing');

    const builtNodes: FlowNode[] = [];
    relays.forEach((n, idx) => {
      builtNodes.push({
        id: `relay-${n.id}`,
        position: { x: n.topoX || 80, y: n.topoY || 80 + idx * 120 },
        data: {
          label: (
            <div className="flex items-center gap-2 text-left">
              <StatusDot status={n.status} enable={n.enable} />
              <Flag code={n.countryCode} />
              <span className="font-semibold">{n.name}</span>
              <RoleBadge role={n.role} isLocal={n.mode === 'local'} />
            </div>
          ),
        },
        style: {
          background: 'var(--xmb-card-solid)',
          color: 'var(--xmb-text)',
          border: '1px solid var(--xmb-border)',
          borderRadius: 14,
          padding: '10px 14px',
          minWidth: 210,
        },
      });
    });

    landings.forEach((n, idx) => {
      builtNodes.push({
        id: `landing-${n.id}`,
        position: { x: n.topoX || 460, y: n.topoY || 80 + idx * 120 },
        data: {
          label: (
            <div className="flex items-center justify-between gap-2 text-left">
              <span className="flex items-center gap-2">
                <StatusDot status={n.status} enable={n.enable} />
                <Flag code={n.countryCode} />
                <span className="font-semibold">{n.name}</span>
              </span>
              <RoleBadge role={n.role} isLocal={n.mode === 'local'} />
            </div>
          ),
        },
        style: {
          background: 'var(--xmb-card-solid)',
          color: 'var(--xmb-text)',
          border: '1px solid var(--xmb-border)',
          borderRadius: 14,
          padding: '10px 14px',
          minWidth: 220,
        },
      });
    });

    const builtEdges: Edge[] = [];
    return { flowNodes: builtNodes, flowEdges: builtEdges };
  }, [nodes]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-[color:var(--xmb-text)]">中转与落地拓扑画布</h1>
            <Badge tone="purple">P4 拖线建转发</Badge>
          </div>
          <p className="text-xs text-[color:var(--xmb-text-muted)]">
            左侧展示中转入口节点，右侧展示落地节点；拖拽连线创建 dokodemo-door 转发与 TCPing 延迟火柴条将在 P4 启用
          </p>
        </div>
        <Button asChild size="sm">
          <Link to="/nodes">
            <Plus className="h-4 w-4" />
            管理节点
          </Link>
        </Button>
      </div>

      <GlassCard className="h-[560px] overflow-hidden p-0">
        <ReactFlow nodes={flowNodes} edges={flowEdges} fitView proOptions={{ hideAttribution: true }}>
          <Background gap={22} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </GlassCard>
    </div>
  );
}
