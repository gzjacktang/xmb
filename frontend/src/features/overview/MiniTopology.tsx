import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Globe, Waypoints } from 'lucide-react';
import type { Forward, Node } from '@/generated/zod';
import { Badge } from '@/components/ui/badge';
import { Flag, StatusDot } from '@/components/xmb/NodeBadges';

const MAX_ROWS = 5;
const ROW_HEIGHT = 36;
const ROW_GAP = 8;
const ROW_STRIDE = ROW_HEIGHT + ROW_GAP;
const TOP_PAD = 4;

function relayColor(index: number): string {
  const idx = ((index % 6) + 6) % 6;
  return `var(--xmb-relay-${idx})`;
}

interface MiniLandingTarget {
  key: string;
  node: Node | null;
  label: string;
  countryCode?: string;
  inboundCount: number;
  incomingCount: number;
}

interface MiniRouteBundle {
  key: string;
  relayKey: string;
  targetKey: string;
  relayIdx: number;
  targetIdx: number;
  colorIndex: number;
  totalCount: number;
  activeCount: number;
  failingCount: number;
  avgLatencyMs: number;
  liveSpeed: number;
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
    visibleRelays,
    hiddenRelayCount,
    visibleTargets,
    hiddenTargetCount,
    bundles,
  } = useMemo(() => {
    const fwdByRelay = new Map<number, number>();
    const fwdByLanding = new Map<number, number>();
    const externalHosts = new Map<string, number>();

    for (const f of forwards) {
      fwdByRelay.set(f.relayNodeId, (fwdByRelay.get(f.relayNodeId) || 0) + 1);
      if (f.landingNodeId && f.landingNodeId > 0) {
        fwdByLanding.set(f.landingNodeId, (fwdByLanding.get(f.landingNodeId) || 0) + 1);
      } else if (f.targetHost) {
        externalHosts.set(f.targetHost, (externalHosts.get(f.targetHost) || 0) + 1);
      }
    }

    const relayCandidates = nodes
      .filter((n) => {
        const r = (n.role || 'landing').toLowerCase();
        return r === 'relay' || r === 'both' || (fwdByRelay.get(n.id) || 0) > 0;
      })
      .sort((a, b) => {
        const diff = (fwdByRelay.get(b.id) || 0) - (fwdByRelay.get(a.id) || 0);
        if (diff !== 0) return diff;
        return a.sortOrder - b.sortOrder || a.id - b.id;
      });

    const relayIdSet = new Set(relayCandidates.map((n) => n.id));
    const landingCandidates: MiniLandingTarget[] = nodes
      .filter((n) => {
        const r = (n.role || 'landing').toLowerCase();
        return (r === 'landing' && !relayIdSet.has(n.id)) || (fwdByLanding.get(n.id) || 0) > 0;
      })
      .map((n) => ({
        key: `landing-${n.id}`,
        node: n,
        label: n.name,
        countryCode: n.countryCode,
        inboundCount: n.inboundCount || 0,
        incomingCount: fwdByLanding.get(n.id) || 0,
      }))
      .sort((a, b) => {
        if (b.incomingCount !== a.incomingCount) return b.incomingCount - a.incomingCount;
        return (a.node?.sortOrder ?? 0) - (b.node?.sortOrder ?? 0);
      });

    for (const [host, count] of externalHosts.entries()) {
      landingCandidates.push({
        key: `ext-${host}`,
        node: null,
        label: host,
        inboundCount: 0,
        incomingCount: count,
      });
    }

    const visRelays = relayCandidates.slice(0, MAX_ROWS);
    const visTargets = landingCandidates.slice(0, MAX_ROWS);

    const relayIdxById = new Map<number, number>();
    visRelays.forEach((n, idx) => relayIdxById.set(n.id, idx));

    const targetIdxByKey = new Map<string, number>();
    visTargets.forEach((t, idx) => targetIdxByKey.set(t.key, idx));

    const nodeById = new Map<number, Node>();
    for (const n of nodes) {
      nodeById.set(n.id, n);
    }

    const bundleMap = new Map<
      string,
      {
        relayIdx: number;
        targetIdx: number;
        relayKey: string;
        targetKey: string;
        forwards: Forward[];
      }
    >();

    for (const f of forwards) {
      const rIdx = relayIdxById.get(f.relayNodeId);
      if (rIdx === undefined) continue;
      const tKey =
        f.landingNodeId && f.landingNodeId > 0
          ? `landing-${f.landingNodeId}`
          : `ext-${f.targetHost}`;
      const tIdx = targetIdxByKey.get(tKey);
      if (tIdx === undefined) continue;
      const bKey = `${f.relayNodeId}->${tKey}`;
      const existing = bundleMap.get(bKey);
      if (existing) {
        existing.forwards.push(f);
      } else {
        bundleMap.set(bKey, {
          relayIdx: rIdx,
          targetIdx: tIdx,
          relayKey: `relay-${f.relayNodeId}`,
          targetKey: tKey,
          forwards: [f],
        });
      }
    }

    const routeBundles: MiniRouteBundle[] = [];
    for (const [key, item] of bundleMap.entries()) {
      let activeCount = 0;
      let failingCount = 0;
      let latSum = 0;
      let latN = 0;
      let liveSpeed = 0;
      for (const f of item.forwards) {
        const relayNode = nodeById.get(f.relayNodeId);
        const relaySuspended = Boolean(relayNode && (!relayNode.enable || relayNode.quotaExceeded));
        const active = f.enable && !f.autoDisabled && !relaySuspended;
        if (active) {
          activeCount += 1;
          liveSpeed += (f.liveUp || 0) + (f.liveDown || 0);
          if (f.consecutiveFails >= 3) {
            failingCount += 1;
          } else if (f.latencyMs > 0) {
            latSum += f.latencyMs;
            latN += 1;
          }
        }
      }
      routeBundles.push({
        key,
        relayKey: item.relayKey,
        targetKey: item.targetKey,
        relayIdx: item.relayIdx,
        targetIdx: item.targetIdx,
        colorIndex: item.relayIdx,
        totalCount: item.forwards.length,
        activeCount,
        failingCount,
        avgLatencyMs: latN > 0 ? Math.round(latSum / latN) : 0,
        liveSpeed,
      });
    }

    return {
      visibleRelays: visRelays,
      hiddenRelayCount: Math.max(0, relayCandidates.length - visRelays.length),
      visibleTargets: visTargets,
      hiddenTargetCount: Math.max(0, landingCandidates.length - visTargets.length),
      bundles: routeBundles,
    };
  }, [nodes, forwards]);

  const rowCount = Math.max(1, visibleRelays.length, visibleTargets.length);
  const canvasHeight = TOP_PAD * 2 + rowCount * ROW_HEIGHT + Math.max(0, rowCount - 1) * ROW_GAP;

  if (visibleRelays.length === 0 && visibleTargets.length === 0) {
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
      <div className="mb-2 flex items-center justify-between text-[11px] text-[color:var(--xmb-text-muted)]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span>中转入口 ({visibleRelays.length + hiddenRelayCount})</span>
          {hiddenRelayCount > 0 ? <Badge tone="neutral">+{hiddenRelayCount}</Badge> : null}
        </span>
        <span className="text-[10px]">
          {bundles.length > 0 ? `${forwards.length} 条转发隧道` : '拖线即可建立中转隧道'}
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          {hiddenTargetCount > 0 ? <Badge tone="neutral">+{hiddenTargetCount}</Badge> : null}
          <span>落地出口 ({visibleTargets.length + hiddenTargetCount})</span>
        </span>
      </div>

      <div className="flex items-start" style={{ minHeight: `${canvasHeight}px` }}>
        <div
          className="flex w-[33%] shrink-0 flex-col"
          style={{ paddingTop: `${TOP_PAD}px`, gap: `${ROW_GAP}px` }}
        >
          {visibleRelays.length === 0 ? (
            <div className="flex h-9 items-center justify-center rounded-lg border border-dashed border-[color:var(--xmb-border-subtle)] px-2 text-[11px] text-[color:var(--xmb-text-muted)]">
              暂无中转机
            </div>
          ) : (
            visibleRelays.map((n, idx) => {
              const rKey = `relay-${n.id}`;
              const isRelated =
                hoveredKey === null ||
                hoveredKey === rKey ||
                bundles.some(
                  (b) =>
                    b.relayKey === rKey && (b.key === hoveredKey || b.targetKey === hoveredKey),
                );
              return (
                <div
                  key={rKey}
                  onMouseEnter={() => setHoveredKey(rKey)}
                  onMouseLeave={() => setHoveredKey(null)}
                  style={{ height: `${ROW_HEIGHT}px` }}
                  className={`flex items-center justify-between gap-1.5 rounded-lg border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] px-2.5 text-xs transition-opacity ${
                    isRelated ? 'opacity-100' : 'opacity-35'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-[color:var(--xmb-text)]">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: relayColor(idx) }}
                    />
                    <StatusDot status={n.status} enable={n.enable && !n.quotaExceeded} />
                    <Flag code={n.countryCode} />
                    <span className="truncate">{n.name}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-[color:var(--xmb-forward)] tabular-nums">
                    {n.forwardCount || 0}转
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="relative flex-1 self-stretch" style={{ height: `${canvasHeight}px` }}>
          <svg
            viewBox={`0 0 200 ${canvasHeight}`}
            preserveAspectRatio="none"
            className="h-full w-full overflow-visible"
            aria-hidden="true"
          >
            {bundles.map((b) => {
              const y1 = TOP_PAD + b.relayIdx * ROW_STRIDE + ROW_HEIGHT / 2;
              const y2 = TOP_PAD + b.targetIdx * ROW_STRIDE + ROW_HEIGHT / 2;
              const d = `M 0 ${y1} C 88 ${y1}, 112 ${y2}, 200 ${y2}`;
              const isHighlighted =
                hoveredKey !== null &&
                (hoveredKey === b.key ||
                  hoveredKey === b.relayKey ||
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

          {bundles.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="rounded-full border border-dashed border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] px-2.5 py-0.5 text-[10px] text-[color:var(--xmb-text-muted)]">
                暂无中转连线
              </span>
            </div>
          ) : (
            bundles.map((b, idx) => {
              const y1 = TOP_PAD + b.relayIdx * ROW_STRIDE + ROW_HEIGHT / 2;
              const y2 = TOP_PAD + b.targetIdx * ROW_STRIDE + ROW_HEIGHT / 2;
              const baseMidY = (y1 + y2) / 2;
              let sameSlotRank = 0;
              let sameSlotTotal = 0;
              for (let j = 0; j < bundles.length; j += 1) {
                const oy1 = TOP_PAD + bundles[j].relayIdx * ROW_STRIDE + ROW_HEIGHT / 2;
                const oy2 = TOP_PAD + bundles[j].targetIdx * ROW_STRIDE + ROW_HEIGHT / 2;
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
                inv * inv * inv * 0 +
                3 * inv * inv * t * 88 +
                3 * inv * t * t * 112 +
                t * t * t * 200;
              const bezierY =
                inv * inv * inv * y1 +
                3 * inv * inv * t * y1 +
                3 * inv * t * t * y2 +
                t * t * t * y2;
              const leftPct = (bezierX / 200) * 100;
              const isHighlighted =
                hoveredKey !== null &&
                (hoveredKey === b.key ||
                  hoveredKey === b.relayKey ||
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
                  className="absolute inline-flex items-center gap-1 rounded-full border bg-[color:var(--xmb-card-solid)] px-2 py-0.5 text-[10px] font-medium tabular-nums shadow-2xs transition-opacity"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span style={{ color: dotColor }}>{bundleLabelText(b)}</span>
                </span>
              );
            })
          )}
        </div>

        <div
          className="flex w-[33%] shrink-0 flex-col"
          style={{ paddingTop: `${TOP_PAD}px`, gap: `${ROW_GAP}px` }}
        >
          {visibleTargets.length === 0 ? (
            <div className="flex h-9 items-center justify-center rounded-lg border border-dashed border-[color:var(--xmb-border-subtle)] px-2 text-[11px] text-[color:var(--xmb-text-muted)]">
              暂无落地机
            </div>
          ) : (
            visibleTargets.map((t) => {
              const isRelated =
                hoveredKey === null ||
                hoveredKey === t.key ||
                bundles.some(
                  (b) =>
                    b.targetKey === t.key && (b.key === hoveredKey || b.relayKey === hoveredKey),
                );
              return (
                <div
                  key={t.key}
                  onMouseEnter={() => setHoveredKey(t.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  style={{ height: `${ROW_HEIGHT}px` }}
                  className={`flex items-center justify-between gap-1.5 rounded-lg border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] px-2.5 text-xs transition-opacity ${
                    isRelated ? 'opacity-100' : 'opacity-35'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-[color:var(--xmb-text)]">
                    {t.node ? (
                      <>
                        <StatusDot
                          status={t.node.status}
                          enable={t.node.enable && !t.node.quotaExceeded}
                        />
                        <Flag code={t.countryCode} />
                      </>
                    ) : (
                      <Globe className="h-3.5 w-3.5 shrink-0 text-[color:var(--xmb-text-muted)]" />
                    )}
                    <span className="truncate">{t.label}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-[color:var(--xmb-inbound)] tabular-nums">
                    {t.node ? `${t.inboundCount}入` : '外部'}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
