import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Globe, Waypoints } from 'lucide-react';
import type { Forward, Node } from '@/generated/zod';
import { Badge } from '@/components/ui/badge';
import { Flag, StatusDot } from '@/components/xmb/NodeBadges';
import { computeNodeDagLayout } from '@/features/topology/dagLayout';

const MAX_ROWS = 5;
const ROW_HEIGHT = 36;
const ROW_GAP = 8;
const ROW_STRIDE = ROW_HEIGHT + ROW_GAP;
const TOP_PAD = 4;

function relayColor(index: number): string {
  const idx = ((index % 6) + 6) % 6;
  return `var(--xmb-relay-${idx})`;
}

interface MiniColumnCard {
  key: string;
  colIndex: number;
  rowIndex: number;
  node: Node | null;
  label: string;
  countryCode?: string;
  inboundCount: number;
  outgoingCount: number;
  colorIndex: number;
}

interface MiniRouteBundle {
  key: string;
  sourceKey: string;
  targetKey: string;
  srcCol: number;
  srcRow: number;
  dstCol: number;
  dstRow: number;
  colorIndex: number;
  totalCount: number;
  activeCount: number;
  failingCount: number;
  avgLatencyMs: number;
}

function bundleLatencyColor(bundle: MiniRouteBundle): string {
  if (bundle.activeCount === 0) return 'var(--xmb-text-muted)';
  if (bundle.failingCount >= bundle.activeCount) return 'var(--xmb-danger)';
  if (bundle.avgLatencyMs <= 0) return 'var(--xmb-text-muted)';
  if (bundle.avgLatencyMs > 120 || bundle.failingCount > 0) return 'var(--xmb-danger)';
  if (bundle.avgLatencyMs > 50) return 'var(--xmb-warn)';
  return 'var(--xmb-online)';
}

function bundleLabelText(bundle: MiniRouteBundle): string {
  if (bundle.activeCount === 0) return '已停用';
  if (bundle.failingCount >= bundle.activeCount) return '不可达';
  const countPrefix = bundle.totalCount > 1 ? `${bundle.totalCount}条·` : '';
  if (bundle.avgLatencyMs > 0) return `${countPrefix}${bundle.avgLatencyMs}ms`;
  return bundle.totalCount > 1 ? `${bundle.totalCount} 条` : '待探测';
}

export function MiniTopology({
  nodes,
  forwards,
}: {
  nodes: Node[];
  forwards: Forward[];
}) {
  const navigate = useNavigate();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const {
    visibleColumns,
    directNodes,
    bundles,
  } = useMemo(() => {
    const dag = computeNodeDagLayout(nodes, forwards);
    const nodeById = new Map<number, Node>();
    const colorByNodeId = new Map<number, number>();
    nodes.forEach((n, idx) => {
      nodeById.set(n.id, n);
      colorByNodeId.set(n.id, idx);
    });

    const cardByKey = new Map<string, MiniColumnCard>();
    const builtCols = dag.columns.map((col) => {
      const allItems: Array<Omit<MiniColumnCard, 'rowIndex'>> = [];
      for (const n of col.nodes) {
        const placement = dag.placements.get(n.id);
        allItems.push({
          key: `node-${n.id}`,
          colIndex: col.index,
          node: n,
          label: n.name,
          countryCode: n.countryCode,
          inboundCount: n.inboundCount || 0,
          outgoingCount: placement?.outgoingCount ?? (n.forwardCount || 0),
          colorIndex: colorByNodeId.get(n.id) ?? 0,
        });
      }
      for (const ext of col.externals) {
        allItems.push({
          key: `ext-${ext.key}`,
          colIndex: col.index,
          node: null,
          label: `${ext.host}:${ext.port}`,
          inboundCount: 0,
          outgoingCount: 0,
          colorIndex: 0,
        });
      }
      const sliced = allItems.slice(0, MAX_ROWS).map((item, rIdx) => {
        const card: MiniColumnCard = { ...item, rowIndex: rIdx };
        cardByKey.set(card.key, card);
        return card;
      });
      return {
        index: col.index,
        title: col.title,
        cards: sliced,
        hiddenCount: Math.max(0, allItems.length - sliced.length),
        totalCount: allItems.length,
      };
    });

    const bundleMap = new Map<
      string,
      {
        src: MiniColumnCard;
        dst: MiniColumnCard;
        forwards: Forward[];
      }
    >();

    for (const hop of dag.resolvedHops) {
      const srcKey = `node-${hop.sourceNodeId}`;
      const dstKey = hop.externalKey ? `ext-${hop.externalKey}` : `node-${hop.targetNodeId}`;
      const srcCard = cardByKey.get(srcKey);
      const dstCard = cardByKey.get(dstKey);
      if (!srcCard || !dstCard || srcCard.colIndex === dstCard.colIndex) continue;

      const bKey = `${srcKey}->${dstKey}`;
      const existing = bundleMap.get(bKey);
      if (existing) {
        existing.forwards.push(hop.forward);
      } else {
        bundleMap.set(bKey, {
          src: srcCard,
          dst: dstCard,
          forwards: [hop.forward],
        });
      }
    }

    const routeBundles: MiniRouteBundle[] = [];
    for (const [key, item] of bundleMap.entries()) {
      let activeCount = 0;
      let failingCount = 0;
      let latSum = 0;
      let latN = 0;
      for (const f of item.forwards) {
        const relayNode = nodeById.get(f.relayNodeId);
        const relaySuspended = Boolean(relayNode && (!relayNode.enable || relayNode.quotaExceeded));
        const active = f.enable && !f.autoDisabled && !relaySuspended;
        if (active) {
          activeCount += 1;
          const broken = Boolean(
            f.upstreamBrokenReason &&
              (f.upstreamBrokenReason.includes('删除') ||
                f.upstreamBrokenReason.includes('环路')),
          );
          if (f.consecutiveFails >= 3 || broken) {
            failingCount += 1;
          } else if (f.latencyMs > 0) {
            latSum += f.latencyMs;
            latN += 1;
          }
        }
      }
      routeBundles.push({
        key,
        sourceKey: item.src.key,
        targetKey: item.dst.key,
        srcCol: item.src.colIndex,
        srcRow: item.src.rowIndex,
        dstCol: item.dst.colIndex,
        dstRow: item.dst.rowIndex,
        colorIndex: item.src.colorIndex,
        totalCount: item.forwards.length,
        activeCount,
        failingCount,
        avgLatencyMs: latN > 0 ? Math.round(latSum / latN) : 0,
      });
    }

    return {
      visibleColumns: builtCols,
      directNodes: dag.directNodes,
      bundles: routeBundles,
    };
  }, [nodes, forwards]);

  if (nodes.length === 0 && forwards.length === 0) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => navigate('/topology')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            navigate('/topology');
          }
        }}
        className="xmb-inner flex flex-col items-center justify-center gap-2 py-8 text-center cursor-pointer hover:bg-[color:var(--xmb-card-hover)] transition-colors"
      >
        <Waypoints className="h-6 w-6 text-[color:var(--xmb-text-muted)]" />
        <p className="text-xs text-[color:var(--xmb-text-muted)]">
          暂无节点与转发连线，点击进入节点图开始编排
        </p>
      </div>
    );
  }

  const colCount = visibleColumns.length;
  const maxRowsInCol = Math.max(1, ...visibleColumns.map((c) => c.cards.length));
  const canvasHeight =
    TOP_PAD * 2 + maxRowsInCol * ROW_HEIGHT + Math.max(0, maxRowsInCol - 1) * ROW_GAP;

  const colWidthFrac = colCount <= 1 ? 0.45 : Math.min(0.3, 0.64 / colCount);
  const gapFrac = colCount <= 1 ? 0 : (1 - colCount * colWidthFrac) / (colCount - 1);
  const colLeftFrac = (colIdx: number) => colIdx * (colWidthFrac + gapFrac);
  const colRightFrac = (colIdx: number) => colLeftFrac(colIdx) + colWidthFrac;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="节点图缩略图，点击进入节点图"
      onClick={() => navigate('/topology')}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          navigate('/topology');
        }
      }}
      className="xmb-inner relative overflow-hidden p-3 cursor-pointer transition-colors hover:border-[color:var(--xmb-inbound)]/35"
    >
      {colCount === 0 ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[11px] text-[color:var(--xmb-text-muted)]">
            <span className="font-medium">直连节点 ({directNodes.length})</span>
            <span className="text-[10px]">拖线即可建立单跳或多跳转发隧道</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {directNodes.slice(0, 6).map((n) => (
              <div
                key={`direct-${n.id}`}
                style={{ height: `${ROW_HEIGHT}px` }}
                className="flex items-center justify-between gap-1.5 rounded-lg border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] px-2.5 text-xs"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-[color:var(--xmb-text)]">
                  <StatusDot status={n.status} enable={n.enable && !n.quotaExceeded} />
                  <Flag code={n.countryCode} />
                  <span className="truncate">{n.name}</span>
                </span>
                <span className="shrink-0 text-[10px] tabular-nums text-[color:var(--xmb-inbound)]">
                  {n.inboundCount || 0}入
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-[color:var(--xmb-text-muted)]">
            <div className="flex flex-wrap items-center gap-2">
              {visibleColumns.map((col) => (
                <span key={`hdr-${col.index}`} className="inline-flex items-center gap-1 font-medium">
                  <span>
                    {col.title} ({col.totalCount})
                  </span>
                  {col.hiddenCount > 0 ? <Badge tone="neutral">+{col.hiddenCount}</Badge> : null}
                </span>
              ))}
            </div>
            <span className="shrink-0 text-[10px]">
              {forwards.length} 条转发 · {colCount} 级拓扑
            </span>
          </div>

          <div className="relative w-full" style={{ height: `${canvasHeight}px` }}>
            <svg
              viewBox={`0 0 1000 ${canvasHeight}`}
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
              aria-hidden="true"
            >
              {bundles.map((b) => {
                const x1 = colRightFrac(b.srcCol) * 1000;
                const x2 = colLeftFrac(b.dstCol) * 1000;
                const y1 = TOP_PAD + b.srcRow * ROW_STRIDE + ROW_HEIGHT / 2;
                const y2 = TOP_PAD + b.dstRow * ROW_STRIDE + ROW_HEIGHT / 2;
                const cx1 = x1 + (x2 - x1) * 0.44;
                const cx2 = x1 + (x2 - x1) * 0.56;
                const d = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;

                const isHighlighted =
                  hoveredKey !== null &&
                  (hoveredKey === b.key ||
                    hoveredKey === b.sourceKey ||
                    hoveredKey === b.targetKey);
                const isDimmed = hoveredKey !== null && !isHighlighted;
                const isFailing = b.activeCount > 0 && b.failingCount >= b.activeCount;
                const stroke =
                  b.activeCount === 0
                    ? 'var(--xmb-text-muted)'
                    : isFailing
                      ? 'var(--xmb-danger)'
                      : relayColor(b.colorIndex);
                const width =
                  (isHighlighted ? 2.6 : 1.9) + Math.min(1.4, (b.totalCount - 1) * 0.45);
                const showFlow = b.activeCount > 0 && !isFailing;

                return (
                  <g key={b.key}>
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={width + 5}
                      strokeLinecap="round"
                      style={{
                        opacity: isDimmed ? 0.04 : isHighlighted ? 0.34 : 0.17,
                      }}
                    />
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={width}
                      strokeLinecap="round"
                      strokeDasharray={b.activeCount === 0 ? '4 4' : undefined}
                      style={{
                        opacity: isDimmed ? 0.18 : b.activeCount > 0 ? 0.92 : 0.42,
                      }}
                    />
                    {showFlow ? (
                      <path
                        d={d}
                        fill="none"
                        stroke="var(--xmb-card-solid)"
                        strokeWidth={Math.max(1.1, width * 0.5)}
                        strokeLinecap="round"
                        className="xmb-edge-animated"
                        style={{ opacity: isDimmed ? 0.08 : 0.72 }}
                      />
                    ) : null}
                  </g>
                );
              })}
            </svg>

            {bundles.map((b, idx) => {
              const x1 = colRightFrac(b.srcCol) * 1000;
              const x2 = colLeftFrac(b.dstCol) * 1000;
              const y1 = TOP_PAD + b.srcRow * ROW_STRIDE + ROW_HEIGHT / 2;
              const y2 = TOP_PAD + b.dstRow * ROW_STRIDE + ROW_HEIGHT / 2;
              const cx1 = x1 + (x2 - x1) * 0.44;
              const cx2 = x1 + (x2 - x1) * 0.56;
              const baseMidY = (y1 + y2) / 2;

              let sameSlotRank = 0;
              let sameSlotTotal = 0;
              for (let j = 0; j < bundles.length; j += 1) {
                if (bundles[j].srcCol !== b.srcCol || bundles[j].dstCol !== b.dstCol) continue;
                const oy1 = TOP_PAD + bundles[j].srcRow * ROW_STRIDE + ROW_HEIGHT / 2;
                const oy2 = TOP_PAD + bundles[j].dstRow * ROW_STRIDE + ROW_HEIGHT / 2;
                if (Math.abs((oy1 + oy2) / 2 - baseMidY) < 12) {
                  if (j < idx) sameSlotRank += 1;
                  sameSlotTotal += 1;
                }
              }

              const t =
                sameSlotTotal <= 1
                  ? 0.5
                  : 0.34 + (0.32 * sameSlotRank) / Math.max(1, sameSlotTotal - 1);
              const inv = 1 - t;
              const bezierX =
                inv * inv * inv * x1 +
                3 * inv * inv * t * cx1 +
                3 * inv * t * t * cx2 +
                t * t * t * x2;
              const bezierY =
                inv * inv * inv * y1 +
                3 * inv * inv * t * y1 +
                3 * inv * t * t * y2 +
                t * t * t * y2;
              const leftPct = bezierX / 10;
              const isHighlighted =
                hoveredKey !== null &&
                (hoveredKey === b.key ||
                  hoveredKey === b.sourceKey ||
                  hoveredKey === b.targetKey);
              const isDimmed = hoveredKey !== null && !isHighlighted;
              const dotColor = bundleLatencyColor(b);

              return (
                <span
                  key={`pill-${b.key}`}
                  onMouseEnter={() => setHoveredKey(b.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  style={{
                    top: `${bezierY}px`,
                    left: `${leftPct}%`,
                    transform: 'translate(-50%, -50%)',
                    opacity: isDimmed ? 0.22 : 1,
                    borderColor: isHighlighted ? relayColor(b.colorIndex) : 'var(--xmb-border)',
                  }}
                  className="absolute z-10 inline-flex items-center gap-1 rounded-full border bg-[color:var(--xmb-card-solid)] px-2 py-0.5 text-[10px] font-medium tabular-nums shadow-2xs transition-opacity"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span style={{ color: dotColor }}>{bundleLabelText(b)}</span>
                </span>
              );
            })}

            {visibleColumns.map((col) => (
              <div
                key={`col-${col.index}`}
                className="absolute top-0 flex flex-col"
                style={{
                  left: `${colLeftFrac(col.index) * 100}%`,
                  width: `${colWidthFrac * 100}%`,
                  paddingTop: `${TOP_PAD}px`,
                  gap: `${ROW_GAP}px`,
                }}
              >
                {col.cards.map((card) => {
                  const isRelated =
                    hoveredKey === null ||
                    hoveredKey === card.key ||
                    bundles.some(
                      (b) =>
                        (b.sourceKey === card.key &&
                          (b.key === hoveredKey || b.targetKey === hoveredKey)) ||
                        (b.targetKey === card.key &&
                          (b.key === hoveredKey || b.sourceKey === hoveredKey)),
                    );

                  return (
                    <div
                      key={card.key}
                      onMouseEnter={() => setHoveredKey(card.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                      style={{ height: `${ROW_HEIGHT}px` }}
                      className={`relative z-10 flex items-center justify-between gap-1 rounded-lg border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] px-2 text-xs transition-opacity ${
                        isRelated ? 'opacity-100' : 'opacity-35'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-[color:var(--xmb-text)]">
                        {card.node ? (
                          <>
                            {card.outgoingCount > 0 ? (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: relayColor(card.colorIndex) }}
                              />
                            ) : null}
                            <StatusDot
                              status={card.node.status}
                              enable={card.node.enable && !card.node.quotaExceeded}
                            />
                            <Flag code={card.countryCode} />
                          </>
                        ) : (
                          <Globe className="h-3.5 w-3.5 shrink-0 text-[color:var(--xmb-text-muted)]" />
                        )}
                        <span className="truncate">{card.label}</span>
                      </span>
                      <span className="shrink-0 text-[10px] tabular-nums text-[color:var(--xmb-text-muted)]">
                        {card.node
                          ? card.outgoingCount > 0 && card.inboundCount > 0
                            ? `${card.inboundCount}入/${card.outgoingCount}转`
                            : card.outgoingCount > 0
                              ? `${card.outgoingCount}转`
                              : `${card.inboundCount}入`
                          : '外部'}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {directNodes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[color:var(--xmb-border-subtle)] pt-2 text-[11px] text-[color:var(--xmb-text-muted)]">
              <span className="font-medium">直连节点 ({directNodes.length})：</span>
              {directNodes.slice(0, 5).map((n) => (
                <span
                  key={`direct-tag-${n.id}`}
                  className="inline-flex items-center gap-1 rounded-full border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] px-2 py-0.5 text-[11px] text-[color:var(--xmb-text)]"
                >
                  <Flag code={n.countryCode} className="text-[11px]" />
                  <span>{n.name}</span>
                </span>
              ))}
              {directNodes.length > 5 ? (
                <Badge tone="neutral">+{directNodes.length - 5}</Badge>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
