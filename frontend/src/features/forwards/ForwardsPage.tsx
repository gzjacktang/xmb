import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarPlus,
  Network,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  Waypoints,
} from 'lucide-react';
import { keys } from '@/api/queryKeys';
import { useForwardsQuery } from '@/api/queries/useForwardsQuery';
import { useInboundOptions } from '@/api/queries/useInboundOptions';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import type { Forward, ForwardBulkResult } from '@/generated/zod';
import { HttpUtil, IntlUtil, SizeFormatter } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Modal } from '@/components/ui/dialog';
import { GlassCard } from '@/components/xmb/GlassCard';
import { StatCard } from '@/components/xmb/StatCard';
import { MetricBar } from '@/components/xmb/MetricBar';
import { SparkBars } from '@/components/xmb/SparkBars';
import {
  Flag,
  forwardLatencyBadge,
  forwardStatusBadge,
} from '@/components/xmb/NodeBadges';
import { ForwardFormDrawer } from './ForwardFormDrawer';
import { ForwardLinksModal } from './ForwardLinksModal';

type ForwardFilter = 'all' | 'active' | 'auto_disabled' | 'disabled' | 'probe_fail';

const GB_BYTES = 1073741824;

export default function ForwardsPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: forwards = [], isLoading } = useForwardsQuery();
  const { data: nodes = [] } = useNodesQuery();
  const { data: inboundOptions = [] } = useInboundOptions();

  const [statusFilter, setStatusFilter] = useState<ForwardFilter>('all');
  const [relayFilter, setRelayFilter] = useState<number>(0);
  const [search, setSearch] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingForward, setEditingForward] = useState<Forward | null>(null);
  const [linksForward, setLinksForward] = useState<Forward | null>(null);
  const [deletingForward, setDeletingForward] = useState<Forward | null>(null);

  const [renewOpen, setRenewOpen] = useState(false);
  const [renewDays, setRenewDays] = useState('30');
  const [renewGB, setRenewGB] = useState('0');
  const [migrateOpen, setMigrateOpen] = useState(false);
  const [migrateTargetNodeId, setMigrateTargetNodeId] = useState<number>(0);
  const [migrateAutoPort, setMigrateAutoPort] = useState<boolean>(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkRunning, setBulkRunning] = useState(false);

  useEffect(() => {
    if (searchParams.get('action') === 'add') {
      setEditingForward(null);
      setDrawerOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const relayNodes = useMemo(() => nodes, [nodes]);

  const kpi = useMemo(() => {
    let active = 0;
    let abnormal = 0;
    let liveUp = 0;
    let liveDown = 0;
    let latSum = 0;
    let latCount = 0;

    for (const f of forwards) {
      if (f.enable && !f.autoDisabled) {
        active += 1;
        if (f.latencyMs > 0 && f.consecutiveFails === 0) {
          latSum += f.latencyMs;
          latCount += 1;
        }
      }
      if (
        f.autoDisabled ||
        (f.enable && (f.consecutiveFails >= 3 || Boolean(f.upstreamBrokenReason)))
      ) {
        abnormal += 1;
      }
      liveUp += f.liveUp || 0;
      liveDown += f.liveDown || 0;
    }

    return {
      total: forwards.length,
      active,
      abnormal,
      liveUp,
      liveDown,
      avgLatency: latCount > 0 ? Math.round(latSum / latCount) : 0,
    };
  }, [forwards]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return forwards.filter((f) => {
      if (relayFilter > 0 && f.relayNodeId !== relayFilter) return false;
      if (statusFilter === 'active' && (!f.enable || f.autoDisabled)) return false;
      if (statusFilter === 'auto_disabled' && !f.autoDisabled) return false;
      if (statusFilter === 'disabled' && f.enable) return false;
      if (statusFilter === 'probe_fail' && (!f.enable || f.autoDisabled || f.consecutiveFails === 0)) {
        return false;
      }
      if (q) {
        const hit =
          String(f.listenPort).includes(q) ||
          f.remark.toLowerCase().includes(q) ||
          (f.clientEmail || '').toLowerCase().includes(q) ||
          (f.relayNodeName || '').toLowerCase().includes(q) ||
          (f.landingNodeName || '').toLowerCase().includes(q) ||
          (f.terminalNodeName || '').toLowerCase().includes(q) ||
          (f.chainDisplay || '').toLowerCase().includes(q) ||
          (f.targetInboundRemark || '').toLowerCase().includes(q) ||
          f.targetHost.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [forwards, relayFilter, statusFilter, search]);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.forwards.root() }),
      queryClient.invalidateQueries({ queryKey: keys.nodes.root() }),
    ]);
  };

  const toggleSelectOne = (id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((f) => selectedIds.has(f.id));

  const toggleSelectAllVisible = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const f of filtered) {
        if (checked) next.add(f.id);
        else next.delete(f.id);
      }
      return next;
    });
  };

  const handleToggleEnable = async (f: Forward, next: boolean) => {
    const msg = await HttpUtil.post(`/panel/api/forwards/setEnable/${f.id}`, { enable: next });
    if (msg?.success) await refreshAll();
  };

  const handleResetTraffic = async (f: Forward) => {
    const msg = await HttpUtil.post(`/panel/api/forwards/resetTraffic/${f.id}`);
    if (msg?.success) await refreshAll();
  };

  const confirmSingleDelete = async () => {
    if (!deletingForward) return;
    const msg = await HttpUtil.post(`/panel/api/forwards/del/${deletingForward.id}`);
    if (msg?.success) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(deletingForward.id);
        return next;
      });
      setDeletingForward(null);
      await refreshAll();
    }
  };

  const runBulkAction = async (payload: {
    action: string;
    addDays?: number;
    addBytes?: number;
    targetRelayNodeId?: number;
    autoReassignPort?: boolean;
  }) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkRunning(true);
    try {
      const msg = await HttpUtil.post<ForwardBulkResult>('/panel/api/forwards/bulk', {
        ids,
        ...payload,
      });
      if (!msg?.success) return;
      const skippedCount = msg.obj?.skipped?.length ?? 0;
      if (skippedCount > 0) {
        getMessage().warning(
          `已完成 ${msg.obj?.updated ?? 0} 条，跳过 ${skippedCount} 条（${msg.obj?.skipped?.[0]?.reason ?? ''}）`,
        );
      }
      if (payload.action === 'delete') {
        setSelectedIds(new Set());
      }
      await refreshAll();
    } finally {
      setBulkRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[color:var(--xmb-text)]">中转转发端口</h1>
          <p className="text-xs text-[color:var(--xmb-text-muted)]">
            汇总管理所有中转机上的 tunnel 端口、独立用户配额、到期自动停用与 30 秒 TCPing 线路质量
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link to="/topology">
              <Network className="h-4 w-4" />
              查看节点图
            </Link>
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditingForward(null);
              setDrawerOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            新建转发
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label="转发端口总数"
          value={kpi.total}
          unit="条"
          subtitle={`启用运行中 ${kpi.active} 条`}
          icon={<Waypoints className="h-4 w-4" />}
          accentVar="var(--xmb-forward)"
        />
        <StatCard
          label="平均线路延迟"
          value={kpi.avgLatency > 0 ? `${kpi.avgLatency}` : '—'}
          unit={kpi.avgLatency > 0 ? 'ms' : undefined}
          subtitle="中转 → 落地 TCPing 中位数"
          accentVar="var(--xmb-online)"
        />
        <StatCard
          label="实时转发速率"
          value={SizeFormatter.speedFormat(kpi.liveUp + kpi.liveDown)}
          subtitle={`↑ ${SizeFormatter.speedFormat(kpi.liveUp)} · ↓ ${SizeFormatter.speedFormat(kpi.liveDown)}`}
          accentVar="var(--xmb-up)"
        />
        <StatCard
          label="超额 / 异常线路"
          value={kpi.abnormal}
          unit="条"
          subtitle="超额到期或连续探测失败"
          accentVar="var(--xmb-danger)"
        />
      </div>

      <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部'],
              ['active', '转发中'],
              ['auto_disabled', '超额/到期'],
              ['disabled', '手动停用'],
              ['probe_fail', '探测丢包'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                statusFilter === key
                  ? 'bg-[color:var(--xmb-inbound)] text-white'
                  : 'bg-[color:var(--xmb-card-inner)] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)]'
              }`}
            >
              {label}
            </button>
          ))}

          {relayNodes.length > 0 ? (
            <NativeSelect
              aria-label="按中转节点筛选"
              value={String(relayFilter)}
              onChange={(e) => setRelayFilter(Number(e.target.value))}
              className="ml-1 h-7 w-40 py-0 text-xs"
            >
              <option value="0">全部中转节点</option>
              {relayNodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </NativeSelect>
          ) : null}
        </div>

        <div className="relative w-56 sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[color:var(--xmb-text-muted)]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜端口 / 用户 / 备注 / 目标..."
            className="h-8 pl-8 text-xs"
          />
        </div>
      </GlassCard>

      {selectedIds.size > 0 ? (
        <GlassCard className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="text-xs font-medium text-[color:var(--xmb-text)]">
            已选中 <strong className="tabular-nums">{selectedIds.size}</strong> 个转发端口
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkRunning}
              onClick={() => void runBulkAction({ action: 'enable' })}
            >
              批量启用
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkRunning}
              onClick={() => void runBulkAction({ action: 'disable' })}
            >
              批量停用
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkRunning}
              onClick={() => void runBulkAction({ action: 'resetTraffic' })}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置流量
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkRunning}
              onClick={() => setRenewOpen(true)}
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              批量续期/加额
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkRunning}
              onClick={() => {
                setMigrateTargetNodeId(nodes[0]?.id ?? 0);
                setMigrateOpen(true);
              }}
            >
              迁移中转机
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={bulkRunning}
              onClick={() => setBulkDeleteOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              批量删除
            </Button>
          </div>
        </GlassCard>
      ) : null}

      <GlassCard className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[color:var(--xmb-border-subtle)] text-xs text-[color:var(--xmb-text-muted)]">
              <th className="w-9 px-3.5 py-3">
                <input
                  type="checkbox"
                  aria-label="全选当前列表转发端口"
                  checked={allVisibleSelected}
                  onChange={(e) => toggleSelectAllVisible(e.target.checked)}
                  className="rounded cursor-pointer"
                />
              </th>
              <th className="px-3.5 py-3 font-medium">端口</th>
              <th className="px-3.5 py-3 font-medium">转发链路</th>
              <th className="px-3.5 py-3 font-medium">归属 / 备注</th>
              <th className="px-3.5 py-3 font-medium">已用 / 额度</th>
              <th className="px-3.5 py-3 font-medium">到期</th>
              <th className="px-3.5 py-3 font-medium">实时速率</th>
              <th className="px-3.5 py-3 font-medium">延迟与丢包</th>
              <th className="px-3.5 py-3 font-medium">状态</th>
              <th className="px-3.5 py-3 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={10} className="px-4 py-12 text-center text-xs text-[color:var(--xmb-text-muted)]">
                  正在加载转发端口…
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-12 text-center text-xs text-[color:var(--xmb-text-muted)]">
                  暂无符合条件的中转转发端口，可点击右上角「新建转发」或在节点图拖线创建
                </td>
              </tr>
            ) : (
              filtered.map((f) => {
                const isExternalRelay = f.relayNodeMode === 'external';
                const downstreamUsed = (f.downstreamUp || 0) + (f.downstreamDown || 0);
                const used = (f.up || 0) + (f.down || 0);
                const hasShareableTarget = Boolean(
                  f.targetInboundId ||
                    f.terminalInboundId ||
                    f.targetForwardId ||
                    f.externalLink ||
                    f.terminalExternalProtocol,
                );
                const statusInfo = forwardStatusBadge(f);
                const latInfo = forwardLatencyBadge(f);
                const sparkSamples = (f.probeSamples || []).map((s) => ({
                  rttMs: s.latencyMs,
                  ok: s.ok,
                }));

                return (
                  <tr
                    key={f.id}
                    className="border-b border-[color:var(--xmb-border-subtle)] last:border-b-0 hover:bg-[color:var(--xmb-card-inner)]"
                  >
                    <td className="px-3.5 py-3">
                      <input
                        type="checkbox"
                        aria-label={`选择转发端口 ${f.listenPort}`}
                        checked={selectedIds.has(f.id)}
                        onChange={(e) => toggleSelectOne(f.id, e.target.checked)}
                        className="rounded cursor-pointer"
                      />
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-mono font-semibold tabular-nums text-[color:var(--xmb-text)]">
                        :{f.listenPort}
                      </div>
                      <div className="text-[11px] uppercase text-[color:var(--xmb-text-muted)]">
                        {f.network}
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <Flag code={f.relayCountryCode} />
                        <Link
                          to={`/nodes/${f.relayNodeId}/forwards`}
                          className="font-medium text-[color:var(--xmb-text)] hover:text-[color:var(--xmb-inbound)]"
                        >
                          {f.relayNodeName || `#${f.relayNodeId}`}
                        </Link>
                        {isExternalRelay ? <Badge tone="amber">前置</Badge> : null}
                        <ArrowRight className="h-3 w-3 text-[color:var(--xmb-text-muted)]" />
                        {f.landingNodeId ? (
                          <>
                            <Flag code={f.landingCountryCode} />
                            <Link
                              to={
                                f.targetForwardId
                                  ? `/nodes/${f.landingNodeId}/forwards`
                                  : `/nodes/${f.landingNodeId}/inbounds`
                              }
                              className="font-medium text-[color:var(--xmb-text)] hover:text-[color:var(--xmb-inbound)]"
                            >
                              {f.landingNodeName}
                            </Link>
                            {f.targetForwardId ? <Badge tone="amber">多跳</Badge> : null}
                            {f.targetInboundProtocol ? (
                              <Badge tone="primary">{f.targetInboundProtocol.toUpperCase()}</Badge>
                            ) : f.terminalExternalProtocol ? (
                              <Badge tone="purple">{f.terminalExternalProtocol.toUpperCase()}</Badge>
                            ) : null}
                          </>
                        ) : (
                          <>
                            <span className="font-mono text-[color:var(--xmb-text)]">
                              {f.targetHost}:{f.targetPort}
                            </span>
                            {f.terminalExternalProtocol ? (
                              <Badge tone="purple">{f.terminalExternalProtocol.toUpperCase()}</Badge>
                            ) : null}
                          </>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[color:var(--xmb-text-muted)] tabular-nums">
                        {f.targetForwardId && f.chainDisplay
                          ? `${f.chainDisplay} · `
                          : f.targetInboundRemark
                            ? `${f.targetInboundRemark} · `
                            : ''}
                        {f.targetHost}:{f.targetPort}
                      </div>
                      {f.upstreamBrokenReason ? (
                        <div className="mt-0.5 text-[11px] text-[color:var(--xmb-danger)]">
                          {f.upstreamBrokenReason}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3.5 py-3 text-xs">
                      {f.clientEmail ? (
                        <Badge tone="purple">{f.clientEmail}</Badge>
                      ) : (
                        <span className="text-[color:var(--xmb-text-muted)]">共享端口</span>
                      )}
                      {f.remark ? (
                        <div className="mt-0.5 text-[color:var(--xmb-text)]">{f.remark}</div>
                      ) : null}
                      {f.subRemark ? (
                        <div className="mt-0.5 text-[11px] text-[color:var(--xmb-inbound)]">
                          订阅名：{f.subRemark}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3.5 py-3 min-w-[155px]">
                      {isExternalRelay ? (
                        <div className="text-xs">
                          {f.downstreamSource ? (
                            <>
                              <div className="font-mono tabular-nums text-[color:var(--xmb-text)]">
                                下游 {SizeFormatter.sizeFormat(downstreamUsed)}
                              </div>
                              <div className="truncate text-[11px] text-[color:var(--xmb-text-muted)]">
                                参考 {f.downstreamSource}
                              </div>
                            </>
                          ) : (
                            <span className="text-[color:var(--xmb-text-muted)]">—（手动前置）</span>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-[11px] tabular-nums">
                            <span>{SizeFormatter.sizeFormat(used)}</span>
                            <span className="text-[color:var(--xmb-text-muted)]">
                              {f.totalBytes > 0 ? SizeFormatter.sizeFormat(f.totalBytes) : '不限'}
                            </span>
                          </div>
                          <MetricBar used={used} total={f.totalBytes} />
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-3 text-xs text-[color:var(--xmb-text-muted)] tabular-nums">
                      {isExternalRelay
                        ? '—'
                        : f.expiryTime > 0
                          ? IntlUtil.formatDate(f.expiryTime)
                          : '永久'}
                    </td>
                    <td className="px-3.5 py-3 text-xs tabular-nums">
                      {isExternalRelay ? (
                        <span className="text-[color:var(--xmb-text-muted)]">—</span>
                      ) : (
                        <>
                          <div className="inline-flex items-center gap-0.5 text-[color:var(--xmb-up)]">
                            <ArrowUp className="h-3 w-3" />
                            {SizeFormatter.speedFormat(f.liveUp || 0)}
                          </div>
                          <div className="inline-flex items-center gap-0.5 ml-1.5 text-[color:var(--xmb-down)]">
                            <ArrowDown className="h-3 w-3" />
                            {SizeFormatter.speedFormat(f.liveDown || 0)}
                          </div>
                        </>
                      )}
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="flex flex-col gap-1">
                        <Badge tone={latInfo.tone} className="w-fit tabular-nums">
                          {latInfo.label}
                        </Badge>
                        {!isExternalRelay ? <SparkBars samples={sparkSamples} /> : null}
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={f.enable}
                          aria-label={`开关转发端口 ${f.listenPort}`}
                          onCheckedChange={(checked) => void handleToggleEnable(f, checked)}
                        />
                        <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
                      </div>
                    </td>
                    <td className="px-3.5 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {hasShareableTarget ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="复制中转节点链接"
                            aria-label={`复制端口 ${f.listenPort} 中转链接`}
                            onClick={() => setLinksForward(f)}
                          >
                            <Share2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                        {!isExternalRelay ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="清零端口流量"
                            aria-label={`清零端口 ${f.listenPort} 流量`}
                            onClick={() => void handleResetTraffic(f)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                        <Button
                          variant="ghost"
                          size="icon"
                          title="编辑转发"
                          aria-label={`编辑端口 ${f.listenPort}`}
                          onClick={() => {
                            setEditingForward(f);
                            setDrawerOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="删除转发"
                          aria-label={`删除端口 ${f.listenPort}`}
                          onClick={() => setDeletingForward(f)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[color:var(--xmb-danger)]" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </GlassCard>

      <ForwardFormDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        editingForward={editingForward}
        nodes={nodes}
        inbounds={inboundOptions}
      />

      <ForwardLinksModal
        open={linksForward != null}
        onOpenChange={(open) => {
          if (!open) setLinksForward(null);
        }}
        forward={linksForward}
      />

      <Modal
        open={deletingForward != null}
        onOpenChange={(open) => {
          if (!open) setDeletingForward(null);
        }}
        title={`删除转发端口 :${deletingForward?.listenPort ?? ''}`}
        description="将立即从中转节点热移除该 tunnel 入站，并从关联用户订阅中撤回该中转入口。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeletingForward(null)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void confirmSingleDelete()}>
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-xs text-[color:var(--xmb-text-muted)]">
          落地节点原有的直连入站与客户端配置不受影响。
        </p>
      </Modal>

      <Modal
        open={renewOpen}
        onOpenChange={setRenewOpen}
        title={`批量续期与追加流量（${selectedIds.size} 个端口）`}
        description="若选中端口曾因到期或超额被自动停用，续期满足条件后将自动恢复转发。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenewOpen(false)}>
              取消
            </Button>
            <Button
              disabled={bulkRunning}
              onClick={async () => {
                const addDays = Math.max(0, Number(renewDays) || 0);
                const addBytes = Math.max(0, Math.round((Number(renewGB) || 0) * GB_BYTES));
                await runBulkAction({ action: 'renew', addDays, addBytes });
                setRenewOpen(false);
              }}
            >
              确认执行
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="bulk-renew-days" className="block text-xs font-medium">
              延长有效天数（天）
            </label>
            <Input
              id="bulk-renew-days"
              type="number"
              min={0}
              value={renewDays}
              onChange={(e) => setRenewDays(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="bulk-renew-gb" className="block text-xs font-medium">
              追加流量额度（GB）
            </label>
            <Input
              id="bulk-renew-gb"
              type="number"
              min={0}
              step="1"
              value={renewGB}
              onChange={(e) => setRenewGB(e.target.value)}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={migrateOpen}
        onOpenChange={setMigrateOpen}
        title={`批量迁移至其他中转节点（${selectedIds.size} 个端口）`}
        description="旧中转节点会自动移除对应 tunnel 入站，目标中转节点热更新接管，用户订阅域名随之自动切换。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMigrateOpen(false)}>
              取消
            </Button>
            <Button
              disabled={bulkRunning || migrateTargetNodeId <= 0}
              onClick={async () => {
                await runBulkAction({
                  action: 'migrate',
                  targetRelayNodeId: migrateTargetNodeId,
                  autoReassignPort: migrateAutoPort,
                });
                setMigrateOpen(false);
              }}
            >
              开始迁移
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="bulk-migrate-node" className="block text-xs font-medium">
              目标中转节点
            </label>
            <NativeSelect
              id="bulk-migrate-node"
              value={String(migrateTargetNodeId)}
              onChange={(e) => setMigrateTargetNodeId(Number(e.target.value))}
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} ({n.publicHost || n.address || '本机'})
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-[color:var(--xmb-card-inner)] px-3 py-2.5 text-xs">
            <span>目标节点端口被占用时自动分配新端口</span>
            <Switch
              checked={migrateAutoPort}
              aria-label="端口冲突时自动重分配端口"
              onCheckedChange={setMigrateAutoPort}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`批量删除 ${selectedIds.size} 个转发端口`}
        description="此操作不可撤销，所有选中转发端口将立即从中转机移除。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulkDeleteOpen(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              disabled={bulkRunning}
              onClick={async () => {
                await runBulkAction({ action: 'delete' });
                setBulkDeleteOpen(false);
              }}
            >
              确认批量删除
            </Button>
          </>
        }
      >
        <p className="text-xs text-[color:var(--xmb-text-muted)]">
          确定要永久移除这 {selectedIds.size} 条中转转发规则吗？
        </p>
      </Modal>
    </div>
  );
}
