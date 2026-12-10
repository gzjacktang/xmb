import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type Edge as FlowEdge,
  type EdgeProps,
} from '@xyflow/react';
import type { Forward } from '@/generated/zod';
import { SizeFormatter } from '@/utils';
import { relayColorVar } from './TopoNodes';

export type TopoMetricMode = 'latency' | 'traffic';

export interface ForwardEdgeData extends Record<string, unknown> {
  forward: Forward;
  colorIndex: number;
  metricMode: TopoMetricMode;
  parallelOffsetY: number;
  highlighted: boolean;
  dimmed: boolean;
  onSelectForward?: (forwardId: number) => void;
  onHoverForward?: (forwardId: number | null) => void;
}

export type ForwardFlowEdge = FlowEdge<ForwardEdgeData, 'forward'>;

function latencyDotColor(forward: Forward): string {
  if (!forward.enable || forward.autoDisabled) return 'var(--xmb-text-muted)';
  if (forward.upstreamBrokenReason) {
    return forward.upstreamBrokenReason.includes('删除') ||
      forward.upstreamBrokenReason.includes('环路')
      ? 'var(--xmb-danger)'
      : 'var(--xmb-warn)';
  }
  if (forward.consecutiveFails >= 3) return 'var(--xmb-danger)';
  if (forward.latencyMs <= 0 && forward.probeSamples.length === 0) {
    return 'var(--xmb-text-muted)';
  }
  if (forward.latencyMs > 120 || forward.consecutiveFails > 0) return 'var(--xmb-danger)';
  if (forward.latencyMs > 50) return 'var(--xmb-warn)';
  return 'var(--xmb-online)';
}

function edgeMetricText(forward: Forward, mode: TopoMetricMode): string {
  const isExternalRelay = forward.relayNodeMode === 'external';
  if (!forward.enable) return '已停用';
  if (forward.autoDisabled) return '超额/到期';
  if (mode === 'traffic') {
    if (isExternalRelay) {
      const refBytes = (forward.downstreamUp || 0) + (forward.downstreamDown || 0);
      return refBytes > 0 ? `下游 ${SizeFormatter.sizeFormat(refBytes)}` : '手动前置';
    }
    const used = (forward.up || 0) + (forward.down || 0);
    const speed = (forward.liveUp || 0) + (forward.liveDown || 0);
    return speed > 0
      ? `${SizeFormatter.speedFormat(speed)} · ${SizeFormatter.sizeFormat(used)}`
      : SizeFormatter.sizeFormat(used);
  }
  if (
    forward.upstreamBrokenReason &&
    (forward.upstreamBrokenReason.includes('删除') ||
      forward.upstreamBrokenReason.includes('环路'))
  ) {
    return '链路中断';
  }
  if (isExternalRelay) return '前置转发';
  if (forward.consecutiveFails >= 3) return '不可达';
  if (forward.latencyMs > 0) return `${forward.latencyMs} ms`;
  if (forward.probeSamples.length > 0) {
    const last = forward.probeSamples[forward.probeSamples.length - 1];
    return last.ok ? `${last.latencyMs} ms` : '丢包';
  }
  return '待测';
}

export function TopoEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<ForwardFlowEdge>) {
  if (!data) return null;
  const {
    forward,
    colorIndex,
    metricMode,
    parallelOffsetY,
    highlighted,
    dimmed,
    onSelectForward,
    onHoverForward,
  } = data;

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.32,
  });

  const isActive = forward.enable && !forward.autoDisabled;
  const isExternalRelay = forward.relayNodeMode === 'external';
  const isBroken = Boolean(
    forward.upstreamBrokenReason &&
      (forward.upstreamBrokenReason.includes('删除') ||
        forward.upstreamBrokenReason.includes('环路')),
  );
  const isFailing = isActive && (forward.consecutiveFails >= 3 || isBroken);
  const strokeColor = !isActive
    ? 'var(--xmb-text-muted)'
    : isFailing
      ? 'var(--xmb-danger)'
      : relayColorVar(colorIndex);

  const liveBps = (forward.liveUp || 0) + (forward.liveDown || 0);
  const speedScale =
    liveBps <= 0 ? 0 : Math.min(2.2, Math.log10(Math.max(10, liveBps / 1024)) * 0.65);
  const baseWidth = (selected || highlighted ? 2.8 : 2.0) + speedScale;
  const dotColor = latencyDotColor(forward);
  const metricText = edgeMetricText(forward, metricMode);
  const showAnimatedFlow = isActive && !isFailing && (liveBps > 0 || selected || highlighted);

  return (
    <>
      <path
        d={edgePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={baseWidth + 5}
        strokeLinecap="round"
        style={{
          opacity: dimmed ? 0.03 : selected || highlighted ? 0.32 : 0.16,
          pointerEvents: 'none',
        }}
      />
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: baseWidth,
          opacity: dimmed ? 0.18 : isActive ? 0.92 : 0.42,
          strokeDasharray: !isActive ? '4 4' : isExternalRelay ? '6 4' : undefined,
        }}
      />
      {showAnimatedFlow ? (
        <path
          d={edgePath}
          fill="none"
          stroke="var(--xmb-card-solid)"
          strokeWidth={Math.max(1.4, baseWidth * 0.55)}
          strokeLinecap="round"
          className="xmb-edge-animated"
          style={{
            opacity: dimmed ? 0.08 : 0.75,
            pointerEvents: 'none',
          }}
        />
      ) : null}

      <EdgeLabelRenderer>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectForward?.(forward.id);
          }}
          onMouseEnter={() => onHoverForward?.(forward.id)}
          onMouseLeave={() => onHoverForward?.(null)}
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY + parallelOffsetY}px)`,
            pointerEvents: 'all',
            opacity: dimmed ? 0.22 : 1,
            borderColor: selected || highlighted ? strokeColor : 'var(--xmb-border)',
          }}
          className="nodrag nopan inline-flex items-center gap-1.5 rounded-full border bg-[color:var(--xmb-card-solid)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[color:var(--xmb-text)] shadow-xs transition-opacity cursor-pointer hover:brightness-98"
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
          <span className="font-mono text-[color:var(--xmb-text-muted)]">
            :{forward.listenPort}
          </span>
          <span style={{ color: metricMode === 'latency' ? dotColor : 'var(--xmb-text)' }}>
            {metricText}
          </span>
        </button>
      </EdgeLabelRenderer>
    </>
  );
}
