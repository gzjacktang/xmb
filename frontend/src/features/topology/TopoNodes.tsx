import { useState } from 'react';
import { Handle, Position, type Node as FlowNode, type NodeProps } from '@xyflow/react';
import { ArrowRight, ChevronDown, ChevronRight, Globe } from 'lucide-react';
import type { Forward, Node as PanelNode } from '@/generated/zod';
import { SizeFormatter } from '@/utils';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Flag, ProtoTag, RoleBadge, StatusDot } from '@/components/xmb/NodeBadges';
import type { NodeDagTier } from './dagLayout';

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

export interface PanelFlowNodeData extends Record<string, unknown> {
  node: PanelNode;
  tier: NodeDagTier;
  colorIndex: number;
  inbounds: TopoInboundItem[];
  outgoingForwards: Forward[];
  incomingForwardCount: number;
  avgLatencyMs: number;
  sectionHeader?: string;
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
  sectionHeader?: string;
  highlighted: boolean;
  dimmed: boolean;
}

export type PanelFlowNode = FlowNode<PanelFlowNodeData, 'panelNode'>;
export type ExternalFlowNode = FlowNode<ExternalTargetNodeData, 'external'>;
export type AnyTopoFlowNode = PanelFlowNode | ExternalFlowNode;

function tierMeta(tier: NodeDagTier): { label: string; tone: BadgeTone } {
  switch (tier) {
    case 'entry':
      return { label: '入口', tone: 'amber' };
    case 'relay':
      return { label: '中继', tone: 'purple' };
    case 'landing':
      return { label: '落地', tone: 'primary' };
    default:
      return { label: '直连', tone: 'neutral' };
  }
}

export function TopoPanelNode({ data, selected }: NodeProps<PanelFlowNode>) {
  const {
    node,
    tier,
    colorIndex,
    inbounds,
    outgoingForwards,
    incomingForwardCount,
    avgLatencyMs,
    sectionHeader,
    groupHeader,
    highlighted,
    dimmed,
  } = data;
  const [expanded, setExpanded] = useState(true);
  const isExternal = node.mode === 'external';
  const accent =
    outgoingForwards.length > 0 ? relayColorVar(colorIndex) : 'var(--xmb-inbound)';
  const liveSpeed = (node.liveUp || 0) + (node.liveDown || 0);
  const activeRing = selected || highlighted;
  const tMeta = tierMeta(tier);
  const hasDetails = inbounds.length > 0 || outgoingForwards.length > 0;

  return (
    <div
      className={`relative min-w-[276px] max-w-[316px] transition-opacity duration-150 ${
        dimmed ? 'opacity-30' : 'opacity-100'
      }`}
    >
      {sectionHeader || groupHeader ? (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {sectionHeader ? (
            <span className="inline-flex items-center rounded-full border border-[color:var(--xmb-border)] bg-[color:var(--xmb-card-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--xmb-text)]">
              {sectionHeader}
            </span>
          ) : null}
          {groupHeader ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--xmb-text-muted)]">
              <Flag code={groupHeader.countryCode} className="text-xs" />
              <span>{groupHeader.countryCode || '未分组'}</span>
              <span className="tabular-nums">· {groupHeader.count} 台</span>
            </span>
          ) : null}
        </div>
      ) : null}

      <div
        className={`xmb-glass-solid relative rounded-2xl px-3.5 py-3 ${
          isExternal ? 'border-dashed' : ''
        }`}
        style={{
          borderLeft: outgoingForwards.length > 0 ? `3px solid ${accent}` : undefined,
          boxShadow: activeRing
            ? `0 0 0 2px ${accent}, var(--xmb-shadow)`
            : 'var(--xmb-shadow)',
        }}
      >
        <Handle
          type="target"
          position={Position.Left}
          id="node-in"
          title={`拖线到 ${node.name} 新建转发`}
          className="!h-3 !w-3 !rounded-full !border-2 !border-[color:var(--xmb-card-solid)] !bg-[color:var(--xmb-inbound)]"
          style={{ left: -6, top: 24 }}
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <StatusDot status={node.status} enable={node.enable && !node.quotaExceeded} />
            <Flag code={node.countryCode} />
            <span className="truncate text-sm font-semibold text-[color:var(--xmb-text)]">
              {node.name}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <RoleBadge isLocal={node.mode === 'local'} isExternal={isExternal} />
            <Badge tone={tMeta.tone}>{tMeta.label}</Badge>
            {hasDetails ? (
              <button
                type="button"
                aria-label={expanded ? '收起节点明细' : '展开节点明细'}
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

        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[color:var(--xmb-text-muted)]">
          <span className="truncate">
            {isExternal
              ? node.publicHost || node.address || node.provider || '手动前置机'
              : node.provider || node.publicHost || node.address || '主控本机'}
          </span>
          {isExternal ? (
            <span className="shrink-0 text-[10px] text-[color:var(--xmb-text-muted)]">
              手动前置
            </span>
          ) : (
            <span className="shrink-0 tabular-nums text-[color:var(--xmb-user)]">
              {liveSpeed > 0 ? SizeFormatter.speedFormat(liveSpeed) : `● ${node.onlineCount || 0}`}
            </span>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-2.5 py-1 text-[11px] tabular-nums">
          <span className="font-medium text-[color:var(--xmb-text)]">
            {isExternal
              ? `${outgoingForwards.length} 前置转发${incomingForwardCount > 0 ? ` · ${incomingForwardCount} 接入` : ''}`
              : `${inbounds.length} 入站 · ${outgoingForwards.length} 转发${incomingForwardCount > 0 ? ` · ${incomingForwardCount} 接入` : ''}`}
          </span>
          {outgoingForwards.length > 0 ? (
            <span
              className="font-medium"
              style={{
                color:
                  isExternal || avgLatencyMs <= 0
                    ? 'var(--xmb-text-muted)'
                    : avgLatencyMs > 120
                      ? 'var(--xmb-danger)'
                      : avgLatencyMs > 50
                        ? 'var(--xmb-warn)'
                        : 'var(--xmb-online)',
              }}
            >
              {isExternal ? '不探测' : avgLatencyMs > 0 ? `均 ${avgLatencyMs} ms` : '待探测'}
            </span>
          ) : null}
        </div>

        {expanded && hasDetails ? (
          <div className="mt-2.5 space-y-1.5">
            {outgoingForwards.map((fwd) => (
              <div
                key={`fwd-chip-${fwd.id}`}
                className="relative flex items-center justify-between gap-2 rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-2.5 py-1.5 text-xs"
              >
                <Handle
                  type="target"
                  position={Position.Left}
                  id={`fwd-${fwd.id}`}
                  title={`拖线到此转发规则 (:${fwd.listenPort}) 创建多跳级联`}
                  className="!h-3 !w-3 !rounded-full !border-2 !border-[color:var(--xmb-card-solid)] !bg-[color:var(--xmb-forward)]"
                  style={{ left: -19 }}
                />

                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-[color:var(--xmb-forward)]">
                    :{fwd.listenPort}
                  </span>
                  <ArrowRight className="h-3 w-3 shrink-0 text-[color:var(--xmb-text-muted)]" />
                  <span className="truncate font-mono text-[11px] text-[color:var(--xmb-text-muted)]">
                    {fwd.subRemark || fwd.remark || `${fwd.targetHost}:${fwd.targetPort}`}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {fwd.terminalExternalProtocol ? (
                    <Badge tone="purple">{fwd.terminalExternalProtocol.toUpperCase()}</Badge>
                  ) : null}
                  <Badge tone="amber">{isExternal ? '前置' : '转发'}</Badge>
                </div>
              </div>
            ))}

            {inbounds.map((ib) => {
              const ibBytes = (ib.up || 0) + (ib.down || 0);
              return (
                <div
                  key={`ib-chip-${ib.id}`}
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
        ) : null}

        <Handle
          type="source"
          position={Position.Right}
          id="node-out"
          title="按住拖线到任意其他节点的入站或已有转发规则即可新建单跳/多跳转发"
          className="!h-3.5 !w-3.5 !rounded-full !border-2 !border-[color:var(--xmb-card-solid)]"
          style={{ background: accent, right: -7, top: 24 }}
        />
      </div>
    </div>
  );
}

export function TopoExternalNode({ data, selected }: NodeProps<ExternalFlowNode>) {
  const { host, port, forwardCount, sectionHeader, highlighted, dimmed } = data;
  const activeRing = selected || highlighted;

  return (
    <div
      className={`relative min-w-[236px] transition-opacity duration-150 ${
        dimmed ? 'opacity-30' : 'opacity-100'
      }`}
    >
      {sectionHeader ? (
        <div className="mb-1.5">
          <span className="inline-flex items-center rounded-full border border-[color:var(--xmb-border)] bg-[color:var(--xmb-card-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--xmb-text)]">
            {sectionHeader}
          </span>
        </div>
      ) : null}

      <div
        className="xmb-glass-solid relative rounded-2xl px-3.5 py-3"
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
    </div>
  );
}
