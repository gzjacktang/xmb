import { useState } from 'react';
import { Handle, Position, type Node as FlowNode, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, Globe } from 'lucide-react';
import type { Node as PanelNode } from '@/generated/zod';
import { SizeFormatter } from '@/utils';
import { Badge } from '@/components/ui/badge';
import { Flag, ProtoTag, RoleBadge, StatusDot } from '@/components/xmb/NodeBadges';

export function relayColorVar(colorIndex: number): string {
  const idx = ((colorIndex % 6) + 6) % 6;
  return `var(--xmb-relay-${idx})`;
}

export interface TopoInboundItem {
  id: number;
  remark: string;
  tag: string;
  port: number;
  protocol: string;
  network: string;
  security: string;
  up: number;
  down: number;
  enable: boolean;
}

export interface RelayFlowNodeData extends Record<string, unknown> {
  node: PanelNode;
  colorIndex: number;
  forwardCount: number;
  avgLatencyMs: number;
  highlighted: boolean;
  dimmed: boolean;
}

export interface LandingFlowNodeData extends Record<string, unknown> {
  node: PanelNode;
  inbounds: TopoInboundItem[];
  incomingForwardCount: number;
  groupHeader?: {
    countryCode: string;
    count: number;
  };
  highlighted: boolean;
  dimmed: boolean;
}

export interface ExternalTargetNodeData extends Record<string, unknown> {
  host: string;
  port: number;
  forwardCount: number;
  highlighted: boolean;
  dimmed: boolean;
}

export type RelayFlowNode = FlowNode<RelayFlowNodeData, 'relay'>;
export type LandingFlowNode = FlowNode<LandingFlowNodeData, 'landing'>;
export type ExternalFlowNode = FlowNode<ExternalTargetNodeData, 'external'>;
export type AnyTopoFlowNode = RelayFlowNode | LandingFlowNode | ExternalFlowNode;

export function TopoRelayNode({ data, selected }: NodeProps<RelayFlowNode>) {
  const { node, colorIndex, forwardCount, avgLatencyMs, highlighted, dimmed } = data;
  const accent = relayColorVar(colorIndex);
  const liveSpeed = (node.liveUp || 0) + (node.liveDown || 0);
  const activeRing = selected || highlighted;

  return (
    <div
      className={`xmb-glass-solid relative min-w-[244px] max-w-[272px] rounded-2xl px-3.5 py-3 transition-opacity duration-150 ${
        dimmed ? 'opacity-30' : 'opacity-100'
      }`}
      style={{
        borderLeft: `3px solid ${accent}`,
        boxShadow: activeRing
          ? `0 0 0 2px ${accent}, var(--xmb-shadow)`
          : 'var(--xmb-shadow)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <StatusDot status={node.status} enable={node.enable} />
          <Flag code={node.countryCode} />
          <span className="truncate text-sm font-semibold text-[color:var(--xmb-text)]">
            {node.name}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <RoleBadge role={node.role} isLocal={node.mode === 'local'} />
        </div>
      </div>

      <div className="mt-1.5 truncate text-[11px] text-[color:var(--xmb-text-muted)]">
        {node.provider || node.publicHost || node.address || '主控本机'}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-2.5 py-1.5 text-[11px] tabular-nums">
        <span className="font-medium text-[color:var(--xmb-text)]">
          {forwardCount} 条转发
        </span>
        <span
          className="font-medium"
          style={{
            color:
              avgLatencyMs <= 0
                ? 'var(--xmb-text-muted)'
                : avgLatencyMs > 120
                  ? 'var(--xmb-danger)'
                  : avgLatencyMs > 50
                    ? 'var(--xmb-warn)'
                    : 'var(--xmb-online)',
          }}
        >
          {avgLatencyMs > 0 ? `均 ${avgLatencyMs} ms` : '待探测'}
        </span>
        <span className="text-[color:var(--xmb-text-muted)]">
          {liveSpeed > 0 ? SizeFormatter.speedFormat(liveSpeed) : `● ${node.onlineCount || 0}`}
        </span>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="relay-out"
        title="按住拖线到右侧落地入站即可新建转发"
        className="!h-3.5 !w-3.5 !rounded-full !border-2 !border-[color:var(--xmb-card-solid)]"
        style={{ background: accent, right: -7 }}
      />
    </div>
  );
}

export function TopoLandingNode({ data, selected }: NodeProps<LandingFlowNode>) {
  const { node, inbounds, incomingForwardCount, groupHeader, highlighted, dimmed } = data;
  const [expanded, setExpanded] = useState(true);
  const activeRing = selected || highlighted;

  return (
    <div
      className={`relative min-w-[276px] max-w-[310px] transition-opacity duration-150 ${
        dimmed ? 'opacity-30' : 'opacity-100'
      }`}
    >
      {groupHeader ? (
        <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--xmb-text-muted)]">
          <Flag code={groupHeader.countryCode} className="text-xs" />
          <span>{groupHeader.countryCode || '未分组'}</span>
          <span className="tabular-nums">· {groupHeader.count} 台</span>
        </div>
      ) : null}

      <div
        className="xmb-glass-solid relative rounded-2xl px-3.5 py-3"
        style={{
          boxShadow: activeRing
            ? '0 0 0 2px var(--xmb-inbound), var(--xmb-shadow)'
            : 'var(--xmb-shadow)',
        }}
      >
        <Handle
          type="target"
          position={Position.Left}
          id="landing-card"
          title="拖线到此落地节点新建转发"
          className="!h-3 !w-3 !rounded-full !border-2 !border-[color:var(--xmb-card-solid)] !bg-[color:var(--xmb-inbound)]"
          style={{ left: -6, top: 24 }}
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <StatusDot status={node.status} enable={node.enable} />
            <Flag code={node.countryCode} />
            <span className="truncate text-sm font-semibold text-[color:var(--xmb-text)]">
              {node.name}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="text-[11px] tabular-nums text-[color:var(--xmb-user)]">
              ● {node.onlineCount || 0}
            </span>
            <RoleBadge role={node.role} isLocal={node.mode === 'local'} />
            {inbounds.length > 0 ? (
              <button
                type="button"
                aria-label={expanded ? '收起入站列表' : '展开入站列表'}
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded((prev) => !prev);
                }}
                className="nodrag rounded-md p-0.5 text-[color:var(--xmb-text-muted)] hover:bg-[color:var(--xmb-card-inner)] hover:text-[color:var(--xmb-text)] cursor-pointer"
              >
                {expanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-1 flex items-center justify-between text-[11px] text-[color:var(--xmb-text-muted)]">
          <span className="truncate">
            {node.provider || node.publicHost || node.address || '主控本机'}
          </span>
          <span className="shrink-0 tabular-nums">
            {inbounds.length} 入站 · {incomingForwardCount} 接入
          </span>
        </div>

        {expanded && inbounds.length > 0 ? (
          <div className="mt-2.5 space-y-1.5">
            {inbounds.map((ib) => {
              const ibBytes = (ib.up || 0) + (ib.down || 0);
              return (
                <div
                  key={ib.id}
                  className="relative flex items-center justify-between gap-2 rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-2.5 py-1.5 text-xs"
                >
                  <Handle
                    type="target"
                    position={Position.Left}
                    id={`ib-${ib.id}`}
                    title={`拖线到此入站 (${ib.remark || ib.tag || `:${ib.port}`}) 新建转发`}
                    className="!h-3 !w-3 !rounded-full !border-2 !border-[color:var(--xmb-card-solid)] !bg-[color:var(--xmb-inbound)]"
                    style={{ left: -19 }}
                  />

                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-[color:var(--xmb-text)]">
                        {ib.remark || ib.tag || `入站 #${ib.id}`}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[color:var(--xmb-text-muted)]">
                        :{ib.port}
                      </span>
                    </div>
                    <ProtoTag
                      protocol={ib.protocol}
                      network={ib.network}
                      security={ib.security}
                    />
                  </div>

                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[color:var(--xmb-text-muted)]">
                    {SizeFormatter.sizeFormat(ibBytes)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : inbounds.length === 0 ? (
          <div className="mt-2 rounded-[10px] border border-dashed border-[color:var(--xmb-border-subtle)] px-2.5 py-2 text-center text-[11px] text-[color:var(--xmb-text-muted)]">
            暂无代理入站，可在节点详情新建
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function TopoExternalNode({ data, selected }: NodeProps<ExternalFlowNode>) {
  const { host, port, forwardCount, highlighted, dimmed } = data;
  const activeRing = selected || highlighted;

  return (
    <div
      className={`xmb-glass-solid relative min-w-[236px] rounded-2xl px-3.5 py-3 transition-opacity duration-150 ${
        dimmed ? 'opacity-30' : 'opacity-100'
      }`}
      style={{
        boxShadow: activeRing
          ? '0 0 0 2px var(--xmb-forward), var(--xmb-shadow)'
          : 'var(--xmb-shadow)',
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        id="external-in"
        className="!h-3 !w-3 !rounded-full !border-2 !border-[color:var(--xmb-card-solid)] !bg-[color:var(--xmb-forward)]"
        style={{ left: -6 }}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[color:var(--xmb-text)]">
          <Globe className="h-3.5 w-3.5 text-[color:var(--xmb-forward)]" />
          外部目标
        </span>
        <Badge tone="amber">{forwardCount} 条转发</Badge>
      </div>
      <div className="mt-1.5 truncate font-mono text-xs text-[color:var(--xmb-text-muted)]">
        {host}:{port}
      </div>
    </div>
  );
}
