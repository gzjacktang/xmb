import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HardDriveDownload,
  LayoutGrid,
  List,
  Network,
  Search,
  Server,
  Waypoints,
} from 'lucide-react';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import { useForwardsQuery } from '@/api/queries/useForwardsQuery';
import { SizeFormatter } from '@/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { GlassCard, InnerTile } from '@/components/xmb/GlassCard';
import { StatCard } from '@/components/xmb/StatCard';
import { NodeCard, NodeRow } from '@/components/xmb/NodeCard';
import { Flag, StatusDot, nodeTrafficUsed } from '@/components/xmb/NodeBadges';

type FilterTab = 'all' | 'landing' | 'relay' | 'offline' | 'quota' | 'sync_error';

export default function OverviewPage() {
  const { data: nodes = [], isLoading } = useNodesQuery();
  const { data: forwards = [] } = useForwardsQuery();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [country, setCountry] = useState<string>('');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const kpi = useMemo(() => {
    let landingTotal = 0;
    let landingOnline = 0;
    let relayTotal = 0;
    let totalInbounds = 0;
    let totalTraffic = 0;
    let liveUp = 0;
    let liveDown = 0;

    for (const n of nodes) {
      const role = (n.role || 'landing').toLowerCase();
      if (role === 'landing' || role === 'both') {
        landingTotal += 1;
        if (n.enable && n.status === 'online') landingOnline += 1;
      }
      if (role === 'relay' || role === 'both') {
        relayTotal += 1;
      }
      totalInbounds += n.inboundCount || 0;
      totalTraffic += nodeTrafficUsed(n);
      liveUp += n.liveUp || 0;
      liveDown += n.liveDown || 0;
    }

    let activeForwards = 0;
    let latSum = 0;
    let latCount = 0;
    for (const f of forwards) {
      if (f.enable && !f.autoDisabled) {
        activeForwards += 1;
        if (f.latencyMs > 0 && f.consecutiveFails === 0) {
          latSum += f.latencyMs;
          latCount += 1;
        }
      }
    }
    const avgForwardLatency = latCount > 0 ? Math.round(latSum / latCount) : 0;

    return {
      landingOnline,
      landingTotal,
      relayTotal,
      activeForwards,
      avgForwardLatency,
      totalInbounds,
      totalTraffic,
      liveUp,
      liveDown,
    };
  }, [nodes, forwards]);

  const countries = useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) {
      const c = (n.countryCode || '').trim().toUpperCase();
      if (c.length === 2) set.add(c);
    }
    return Array.from(set).sort();
  }, [nodes]);

  const alerts = useMemo(() => {
    const list: Array<{ id: string; level: 'danger' | 'warn'; text: string; to: string }> = [];
    const now = Date.now();
    for (const n of nodes) {
      if (!n.enable) continue;
      if (n.status === 'upgrade_required') {
        list.push({
          id: `upg-${n.id}`,
          level: 'warn',
          text: `${n.name}：Agent 协议版本过旧，需要升级`,
          to: `/nodes/${n.id}`,
        });
      } else if (n.mode !== 'local' && n.status !== 'online') {
        list.push({
          id: `off-${n.id}`,
          level: 'danger',
          text: `${n.name} 当前处于离线状态${n.lastError ? `（${n.lastError}）` : ''}`,
          to: `/nodes/${n.id}`,
        });
      } else if (n.lastError) {
        list.push({
          id: `err-${n.id}`,
          level: 'danger',
          text: `${n.name} 同步失败：${n.lastError}`,
          to: `/nodes/${n.id}`,
        });
      }
      if (n.quotaBytes > 0) {
        const pct = Math.round((nodeTrafficUsed(n) / n.quotaBytes) * 100);
        if (pct >= 80) {
          list.push({
            id: `quota-${n.id}`,
            level: pct >= 95 ? 'danger' : 'warn',
            text: `${n.name} 周期流量已达 ${pct}%`,
            to: `/nodes/${n.id}`,
          });
        }
      }
    }
    for (const f of forwards) {
      if (!f.enable) continue;
      const label = `${f.relayNodeName || `#${f.relayNodeId}`}:${f.listenPort}`;
      if (f.autoDisabled) {
        list.push({
          id: `fwd-auto-${f.id}`,
          level: 'warn',
          text: `转发端口 ${label} 因流量超额或到期已自动停用`,
          to: '/forwards',
        });
        continue;
      }
      if (f.consecutiveFails >= 3) {
        list.push({
          id: `fwd-fail-${f.id}`,
          level: 'danger',
          text: `转发线路 ${label} → ${f.landingNodeName || f.targetHost} 连续 ${f.consecutiveFails} 次探测不可达`,
          to: '/topology',
        });
      }
      if (f.totalBytes > 0) {
        const pct = Math.round((((f.up || 0) + (f.down || 0)) / f.totalBytes) * 100);
        if (pct >= 90) {
          list.push({
            id: `fwd-quota-${f.id}`,
            level: pct >= 98 ? 'danger' : 'warn',
            text: `转发端口 ${label} 流量已用 ${pct}%`,
            to: '/forwards',
          });
        }
      }
      if (f.expiryTime > 0 && f.expiryTime - now <= 3 * 86400 * 1000 && f.expiryTime > now) {
        const daysLeft = Math.max(1, Math.ceil((f.expiryTime - now) / (86400 * 1000)));
        list.push({
          id: `fwd-exp-${f.id}`,
          level: 'warn',
          text: `转发端口 ${label} 将在 ${daysLeft} 天内到期`,
          to: '/forwards',
        });
      }
    }
    return list;
  }, [nodes, forwards]);

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return nodes.filter((n) => {
      const role = (n.role || 'landing').toLowerCase();
      if (filter === 'landing' && role !== 'landing' && role !== 'both') return false;
      if (filter === 'relay' && role !== 'relay' && role !== 'both') return false;
      if (filter === 'offline' && (n.mode === 'local' || !n.enable || n.status === 'online')) return false;
      if (filter === 'quota') {
        if (!n.quotaBytes || nodeTrafficUsed(n) / n.quotaBytes < 0.8) return false;
      }
      if (filter === 'sync_error') {
        if (!n.lastError && n.status !== 'upgrade_required') return false;
      }
      if (country && (n.countryCode || '').toUpperCase() !== country) return false;
      if (q) {
        const hit =
          n.name.toLowerCase().includes(q) ||
          (n.publicHost || '').toLowerCase().includes(q) ||
          n.address.toLowerCase().includes(q) ||
          (n.provider || '').toLowerCase().includes(q) ||
          (n.remark || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [nodes, filter, country, search]);

  const relayPreview = useMemo(
    () => nodes.filter((n) => n.role === 'relay' || n.role === 'both').slice(0, 4),
    [nodes],
  );
  const landingPreview = useMemo(
    () => nodes.filter((n) => (n.role || 'landing') === 'landing').slice(0, 4),
    [nodes],
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard
          label="落地节点在线"
          value={`${kpi.landingOnline}/${kpi.landingTotal}`}
          subtitle="主控本机与 Agent 落地"
          icon={<Server className="h-4 w-4" />}
          accentVar="var(--xmb-online)"
        />
        <StatCard
          label="中转节点"
          value={kpi.relayTotal}
          unit="台"
          subtitle={
            kpi.activeForwards > 0
              ? `${kpi.activeForwards} 条转发${kpi.avgForwardLatency > 0 ? ` · 均 ${kpi.avgForwardLatency} ms` : ''}`
              : '入口中转集群'
          }
          icon={<Waypoints className="h-4 w-4" />}
          accentVar="var(--xmb-forward)"
        />
        <StatCard
          label="启用入站总数"
          value={kpi.totalInbounds}
          unit="个"
          subtitle="跨节点统一编排"
          icon={<Network className="h-4 w-4" />}
          accentVar="var(--xmb-inbound)"
        />
        <StatCard
          label="累计周期流量"
          value={SizeFormatter.sizeFormat(kpi.totalTraffic)}
          subtitle="全部节点统计汇总"
          icon={<HardDriveDownload className="h-4 w-4" />}
          accentVar="var(--xmb-traffic)"
        />
        <StatCard
          label="实时总速率"
          value={SizeFormatter.speedFormat(kpi.liveUp + kpi.liveDown)}
          subtitle={`↑ ${SizeFormatter.speedFormat(kpi.liveUp)} · ↓ ${SizeFormatter.speedFormat(kpi.liveDown)}`}
          icon={<Activity className="h-4 w-4" />}
          accentVar="var(--xmb-up)"
          className="col-span-2 sm:col-span-1"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <GlassCard className="lg:col-span-2 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[color:var(--xmb-text)]">迷你拓扑概览</h2>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                中转入口与落地节点分布预览（点击进入完整拓扑画布）
              </p>
            </div>
            <Button asChild variant="secondary" size="sm">
              <Link to="/topology">
                打开拓扑
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-4 py-1">
            <InnerTile className="space-y-2 p-3">
              <div className="text-xs font-medium text-[color:var(--xmb-text-muted)]">中转列</div>
              {relayPreview.length === 0 ? (
                <div className="py-4 text-center text-xs text-[color:var(--xmb-text-muted)]">
                  暂无中转节点，可在节点页添加角色为「中转」的机器
                </div>
              ) : (
                relayPreview.map((n) => (
                  <Link
                    key={n.id}
                    to={`/nodes/${n.id}`}
                    className="flex items-center justify-between rounded-lg bg-[color:var(--xmb-card)] px-2.5 py-1.5 text-xs hover:brightness-98"
                  >
                    <span className="flex items-center gap-1.5 truncate font-medium">
                      <StatusDot status={n.status} enable={n.enable} />
                      <Flag code={n.countryCode} />
                      {n.name}
                    </span>
                    <span className="text-[color:var(--xmb-text-muted)] tabular-nums">
                      {n.publicHost || n.address || '待连接'}
                    </span>
                  </Link>
                ))
              )}
            </InnerTile>

            <InnerTile className="space-y-2 p-3">
              <div className="text-xs font-medium text-[color:var(--xmb-text-muted)]">落地列</div>
              {landingPreview.length === 0 ? (
                <div className="py-4 text-center text-xs text-[color:var(--xmb-text-muted)]">
                  暂无落地节点
                </div>
              ) : (
                landingPreview.map((n) => (
                  <Link
                    key={n.id}
                    to={`/nodes/${n.id}`}
                    className="flex items-center justify-between rounded-lg bg-[color:var(--xmb-card)] px-2.5 py-1.5 text-xs hover:brightness-98"
                  >
                    <span className="flex items-center gap-1.5 truncate font-medium">
                      <StatusDot status={n.status} enable={n.enable} />
                      <Flag code={n.countryCode} />
                      {n.name}
                    </span>
                    <span className="text-[color:var(--xmb-inbound)] tabular-nums">
                      {n.inboundCount || 0} 入站
                    </span>
                  </Link>
                ))
              )}
            </InnerTile>
          </div>
        </GlassCard>

        <GlassCard className="flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[color:var(--xmb-text)]">实时状态告警</h2>
            <Badge tone={alerts.length > 0 ? 'amber' : 'green'}>
              {alerts.length > 0 ? `${alerts.length} 条异常` : '运行正常'}
            </Badge>
          </div>

          {alerts.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center">
              <CheckCircle2 className="h-7 w-7 text-[color:var(--xmb-online)]" />
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                所有启用节点状态正常，无离线或流量超限告警
              </p>
            </div>
          ) : (
            <div className="max-h-44 space-y-2 overflow-y-auto">
              {alerts.map((a) => (
                <Link
                  key={a.id}
                  to={a.to}
                  className="xmb-inner flex items-start gap-2 px-3 py-2 text-xs hover:bg-[color:var(--xmb-card-hover)]"
                >
                  <AlertTriangle
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                      a.level === 'danger'
                        ? 'text-[color:var(--xmb-danger)]'
                        : 'text-[color:var(--xmb-warn)]'
                    }`}
                  />
                  <span className="text-[color:var(--xmb-text)]">{a.text}</span>
                </Link>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部'],
              ['landing', '落地'],
              ['relay', '中转'],
              ['offline', '离线'],
              ['quota', '流量告警'],
              ['sync_error', '同步异常'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                filter === key
                  ? 'bg-[color:var(--xmb-inbound)] text-white'
                  : 'bg-[color:var(--xmb-card-inner)] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
              }`}
            >
              {label}
            </button>
          ))}

          {countries.length > 0 ? (
            <div className="ml-1 flex flex-wrap items-center gap-1 border-l border-[color:var(--xmb-border-subtle)] pl-2.5">
              {countries.map((cc) => (
                <button
                  key={cc}
                  type="button"
                  onClick={() => setCountry((prev) => (prev === cc ? '' : cc))}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                    country === cc
                      ? 'bg-[color:var(--xmb-traffic)] text-white'
                      : 'bg-[color:var(--xmb-card-inner)] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
                  }`}
                >
                  <Flag code={cc} className="text-xs" />
                  {cc}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-48 sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[color:var(--xmb-text-muted)]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索节点..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="xmb-inner inline-flex p-0.5">
            <button
              type="button"
              aria-label="卡片视图"
              onClick={() => setViewMode('grid')}
              className={`rounded-md p-1.5 cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text)] shadow-2xs'
                  : 'text-[color:var(--xmb-text-muted)]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="列表视图"
              onClick={() => setViewMode('list')}
              className={`rounded-md p-1.5 cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[color:var(--xmb-card-solid)] text-[color:var(--xmb-text)] shadow-2xs'
                  : 'text-[color:var(--xmb-text-muted)]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </GlassCard>

      {isLoading ? (
        <GlassCard className="py-12 text-center text-sm text-[color:var(--xmb-text-muted)]">
          正在加载节点状态…
        </GlassCard>
      ) : filteredNodes.length === 0 ? (
        <GlassCard className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <p className="text-sm text-[color:var(--xmb-text-muted)]">没有符合筛选条件的节点</p>
          <Button asChild size="sm">
            <Link to="/nodes">前往节点管理</Link>
          </Button>
        </GlassCard>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredNodes.map((node) => (
            <NodeCard key={node.id} node={node} />
          ))}
        </div>
      ) : (
        <GlassCard className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[color:var(--xmb-border-subtle)] text-xs text-[color:var(--xmb-text-muted)]">
                <th className="px-3.5 py-2.5 font-medium">节点</th>
                <th className="px-3.5 py-2.5 font-medium">地址 / 厂商</th>
                <th className="px-3.5 py-2.5 font-medium">周期流量 / 额度</th>
                <th className="px-3.5 py-2.5 font-medium">入站与在线</th>
                <th className="px-3.5 py-2.5 font-medium">实时速率</th>
                <th className="px-3.5 py-2.5 font-medium">同步</th>
                <th className="px-3.5 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredNodes.map((node) => (
                <NodeRow key={node.id} node={node} />
              ))}
            </tbody>
          </table>
        </GlassCard>
      )}
    </div>
  );
}
