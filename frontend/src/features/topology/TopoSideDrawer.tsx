import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  Copy,
  ExternalLink,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { z } from 'zod';
import { keys } from '@/api/queryKeys';
import {
  ForwardShareLinkSchema,
  type Forward,
  type ForwardShareLink,
  type Node as PanelNode,
} from '@/generated/zod';
import { ClipboardManager, HttpUtil, IntlUtil, SizeFormatter } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { parseMsg } from '@/utils/zodValidate';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { SideDrawer } from '@/components/ui/drawer';
import { InnerTile } from '@/components/xmb/GlassCard';
import { MetricBar } from '@/components/xmb/MetricBar';
import { SparkBars } from '@/components/xmb/SparkBars';
import {
  Flag,
  RoleBadge,
  StatusDot,
  forwardLatencyBadge,
  forwardStatusBadge,
  nodeTrafficUsed,
} from '@/components/xmb/NodeBadges';

const ShareLinkListSchema = z.array(ForwardShareLinkSchema);

export interface TopoSideDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedForward: Forward | null;
  selectedNode: PanelNode | null;
  nodeForwards: Forward[];
  onSelectForward: (forwardId: number) => void;
  onEditForward: (forward: Forward) => void;
  onToggleForwardEnable: (forward: Forward, enable: boolean) => void;
  onResetForwardTraffic: (forward: Forward) => void;
  onDeleteForward: (forward: Forward) => void;
  onCreateForwardForNode: (node: PanelNode) => void;
}

export function TopoSideDrawer({
  open,
  onOpenChange,
  selectedForward,
  selectedNode,
  nodeForwards,
  onSelectForward,
  onEditForward,
  onToggleForwardEnable,
  onResetForwardTraffic,
  onDeleteForward,
  onCreateForwardForNode,
}: TopoSideDrawerProps) {
  const linksQuery = useQuery({
    queryKey: keys.forwards.links(selectedForward?.id ?? 0),
    enabled:
      open &&
      Boolean(
        selectedForward &&
          selectedForward.id > 0 &&
          (selectedForward.targetInboundId ||
            selectedForward.terminalInboundId ||
            selectedForward.targetForwardId ||
            selectedForward.externalLink ||
            selectedForward.terminalExternalProtocol),
      ),
    queryFn: async (): Promise<ForwardShareLink[]> => {
      if (!selectedForward) return [];
      const msg = await HttpUtil.get(
        `/panel/api/forwards/links/${selectedForward.id}`,
        undefined,
        { silent: true },
      );
      if (!msg?.success) return [];
      const parsed = parseMsg(msg, ShareLinkListSchema, 'forwards/links');
      return Array.isArray(parsed.obj) ? parsed.obj : [];
    },
  });

  const latencySeries = useMemo(() => {
    if (!selectedForward) return [];
    return (selectedForward.probeSamples || []).map((s, idx) => ({
      idx: idx + 1,
      timeLabel: s.timestamp > 0 ? dayjs(s.timestamp * 1000).format('HH:mm:ss') : `#${idx + 1}`,
      rtt: s.ok ? s.latencyMs : 0,
      ok: s.ok,
    }));
  }, [selectedForward]);

  const copyText = async (text: string, tip: string) => {
    if (!text) return;
    const ok = await ClipboardManager.copyText(text);
    if (ok) getMessage().success(tip);
  };

  if (selectedForward) {
    const f = selectedForward;
    const isExternalRelay = f.relayNodeMode === 'external';
    const downstreamUsed = (f.downstreamUp || 0) + (f.downstreamDown || 0);
    const used = (f.up || 0) + (f.down || 0);
    const statusInfo = forwardStatusBadge(f);
    const latInfo = forwardLatencyBadge(f);
    const sparkSamples = (f.probeSamples || []).map((s) => ({
      rttMs: s.latencyMs,
      ok: s.ok,
    }));
    const links = linksQuery.data ?? [];

    return (
      <SideDrawer
        open={open}
        onOpenChange={onOpenChange}
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono text-[color:var(--xmb-forward)]">:{f.listenPort}</span>
            <span>{f.relayNodeName || `#${f.relayNodeId}`}</span>
            <ArrowRight className="h-4 w-4 text-[color:var(--xmb-text-muted)]" />
            <span>{f.landingNodeName || `${f.targetHost}:${f.targetPort}`}</span>
          </span>
        }
        description={
          f.targetForwardId && f.chainDisplay
            ? `多跳链路：${f.chainDisplay} (${f.targetHost}:${f.targetPort})`
            : f.targetInboundRemark
              ? `落地入站：${f.targetInboundRemark} (${(f.targetInboundProtocol || 'vless').toUpperCase()} · ${f.targetHost}:${f.targetPort})`
              : `外部目标：${f.targetHost}:${f.targetPort}`
        }
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="danger"
              size="sm"
              onClick={() => onDeleteForward(f)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除线路
            </Button>
            <div className="flex items-center gap-2">
              {!isExternalRelay ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onResetForwardTraffic(f)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  清零流量
                </Button>
              ) : null}
              <Button size="sm" onClick={() => onEditForward(f)}>
                <Pencil className="h-3.5 w-3.5" />
                编辑转发
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <InnerTile className="flex items-center justify-between px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
              <Badge tone="neutral">{f.network.toUpperCase()}</Badge>
              {f.targetForwardId ? <Badge tone="amber">多跳级联</Badge> : null}
              {f.clientEmail ? <Badge tone="purple">专属 · {f.clientEmail}</Badge> : null}
              {f.remark ? (
                <span className="text-xs text-[color:var(--xmb-text-muted)]">{f.remark}</span>
              ) : null}
            </div>
            <Switch
              checked={f.enable}
              aria-label={`开关转发端口 ${f.listenPort}`}
              onCheckedChange={(checked) => onToggleForwardEnable(f, checked)}
            />
          </InnerTile>

          {f.upstreamBrokenReason ? (
            <InnerTile className="px-3.5 py-2.5 text-xs text-[color:var(--xmb-danger)]">
              链路异常：{f.upstreamBrokenReason}
            </InnerTile>
          ) : null}

          {isExternalRelay ? (
            <InnerTile className="space-y-2 p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[color:var(--xmb-text)]">
                  前置机模式与下游流量参考
                </span>
                <Badge tone="amber">手动前置</Badge>
              </div>
              <p className="text-[11px] text-[color:var(--xmb-text-muted)]">
                该线路位于自定义前置机上（实际转发由你的 nftables / haproxy 执行），主控不对其进行连接或探测。
              </p>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <div className="rounded-lg bg-[color:var(--xmb-card)] px-2.5 py-1.5">
                  <div className="text-[11px] text-[color:var(--xmb-text-muted)]">下游参考总流量</div>
                  <div className="mt-0.5 font-mono tabular-nums">
                    {f.downstreamSource
                      ? SizeFormatter.sizeFormat(downstreamUsed)
                      : '暂无受控下游统计'}
                  </div>
                </div>
                <div className="rounded-lg bg-[color:var(--xmb-card)] px-2.5 py-1.5">
                  <div className="text-[11px] text-[color:var(--xmb-text-muted)]">参考统计来源</div>
                  <div className="mt-0.5 truncate font-mono">
                    {f.downstreamSource || '外部目标（无受控统计）'}
                  </div>
                </div>
              </div>
            </InnerTile>
          ) : (
            <>
              <InnerTile className="space-y-3 p-3.5">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[color:var(--xmb-text)]">
                      线路 TCPing 延迟与丢包（30 秒周期）
                    </div>
                    <div className="text-[11px] text-[color:var(--xmb-text-muted)]">
                      最近 {f.probeSamples.length}/20 次握手 · 丢包率 {f.lossPct}%
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Badge tone={latInfo.tone}>{latInfo.label}</Badge>
                    <SparkBars samples={sparkSamples} />
                  </div>
                </div>

                {latencySeries.length > 0 ? (
                  <div className="h-36 w-full pt-1">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={latencySeries} margin={{ top: 4, right: 6, left: -18, bottom: 0 }}>
                        <XAxis
                          dataKey="timeLabel"
                          tick={{ fontSize: 10, fill: 'var(--xmb-text-muted)' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          unit="ms"
                          tick={{ fontSize: 10, fill: 'var(--xmb-text-muted)' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <RechartsTooltip
                          contentStyle={{
                            backgroundColor: 'var(--xmb-card-solid)',
                            borderColor: 'var(--xmb-border)',
                            borderRadius: 10,
                            fontSize: 12,
                            color: 'var(--xmb-text)',
                          }}
                          formatter={(val: unknown, _name: unknown, item: { payload?: { ok?: boolean } }) => [
                            item?.payload?.ok ? `${String(val)} ms` : '连接超时/丢包',
                            'TCPing',
                          ]}
                        />
                        <Area
                          type="monotone"
                          dataKey="rtt"
                          stroke="var(--xmb-inbound)"
                          strokeWidth={2}
                          fill="var(--xmb-inbound)"
                          fillOpacity={0.16}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="py-5 text-center text-xs text-[color:var(--xmb-text-muted)]">
                    等待中转 Agent 上报首轮 TCPing 探测样本…
                  </div>
                )}
              </InnerTile>

              <InnerTile className="space-y-2.5 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[color:var(--xmb-text)]">端口流量与有效期</span>
                  <span className="font-mono tabular-nums">
                    {SizeFormatter.sizeFormat(used)} /{' '}
                    {f.totalBytes > 0 ? SizeFormatter.sizeFormat(f.totalBytes) : '不限额度'}
                  </span>
                </div>
                <MetricBar used={used} total={f.totalBytes} />
                <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                  <div className="rounded-lg bg-[color:var(--xmb-card)] px-2.5 py-1.5">
                    <div className="text-[11px] text-[color:var(--xmb-text-muted)]">实时速率</div>
                    <div className="mt-0.5 font-mono tabular-nums">
                      ↑ {SizeFormatter.speedFormat(f.liveUp || 0)} · ↓{' '}
                      {SizeFormatter.speedFormat(f.liveDown || 0)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[color:var(--xmb-card)] px-2.5 py-1.5">
                    <div className="text-[11px] text-[color:var(--xmb-text-muted)]">到期时间</div>
                    <div className="mt-0.5 tabular-nums">
                      {f.expiryTime > 0 ? IntlUtil.formatDate(f.expiryTime) : '永久有效'}
                    </div>
                  </div>
                </div>
              </InnerTile>
            </>
          )}

          {f.targetInboundId || f.terminalInboundId || f.targetForwardId || f.externalLink || f.terminalExternalProtocol ? (
            <InnerTile className="space-y-2.5 p-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-[color:var(--xmb-text)]">
                    经过此中转的分享链接 ({links.length})
                  </div>
                  <div className="text-[11px] text-[color:var(--xmb-text-muted)]">
                    已将落地地址替换为 {f.relayPublicHost || '中转地址'}:{f.listenPort}
                  </div>
                </div>
                {links.length > 0 ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void copyText(
                        links.map((item) => item.link).join('\n'),
                        '已复制全部中转链接',
                      )
                    }
                  >
                    <Copy className="h-3.5 w-3.5" />
                    全部复制
                  </Button>
                ) : null}
              </div>

              {linksQuery.isLoading ? (
                <div className="py-3 text-center text-xs text-[color:var(--xmb-text-muted)]">
                  正在加载链接…
                </div>
              ) : links.length === 0 ? (
                <div className="py-3 text-center text-xs text-[color:var(--xmb-text-muted)]">
                  目标落地入站暂无已挂载的启用客户端
                </div>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto">
                  {links.map((item) => (
                    <div
                      key={`${item.clientId}-${item.clientEmail}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[color:var(--xmb-card)] px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Badge tone="primary">{item.clientEmail}</Badge>
                          <span className="truncate font-medium">{item.remark}</span>
                        </div>
                        <div className="truncate font-mono text-[11px] text-[color:var(--xmb-text-muted)]">
                          {item.link}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void copyText(item.link, `已复制 ${item.clientEmail} 的中转链接`)
                        }
                      >
                        <Copy className="h-3.5 w-3.5" />
                        复制
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </InnerTile>
          ) : null}
        </div>
      </SideDrawer>
    );
  }

  if (selectedNode) {
    const n = selectedNode;
    const used = nodeTrafficUsed(n);
    const isLocal = n.mode === 'local';
    const isExternal = n.mode === 'external';

    return (
      <SideDrawer
        open={open}
        onOpenChange={onOpenChange}
        title={
          <span className="inline-flex items-center gap-2">
            <StatusDot status={n.status} enable={n.enable} />
            <Flag code={n.countryCode} />
            <span>{n.name}</span>
            <RoleBadge role={n.role} isLocal={isLocal} isExternal={isExternal} />
          </span>
        }
        description={
          isExternal
            ? `${n.publicHost || n.address || ''}（手动登记前置机 · 不装软件不探测）`
            : n.provider || n.publicHost || n.address || '主控本机直管节点'
        }
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onCreateForwardForNode(n)}
            >
              <Plus className="h-3.5 w-3.5" />
              新建关联转发
            </Button>
            <Button asChild size="sm">
              <Link to={isExternal ? `/nodes/${n.id}/forwards` : `/nodes/${n.id}`}>
                打开节点详情
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <InnerTile>
              <div className="text-[color:var(--xmb-text-muted)]">对外地址</div>
              <div className="mt-1 truncate font-mono text-sm">
                {n.publicHost || n.address || n.remoteIp || '本机'}
              </div>
            </InnerTile>
            <InnerTile>
              <div className="text-[color:var(--xmb-text-muted)]">实时速率</div>
              <div className="mt-1 font-mono text-sm tabular-nums">
                {SizeFormatter.speedFormat((n.liveUp || 0) + (n.liveDown || 0))}
              </div>
            </InnerTile>
            <InnerTile>
              <div className="text-[color:var(--xmb-text-muted)]">入站 / 转发</div>
              <div className="mt-1 font-mono text-sm tabular-nums">
                {n.inboundCount || 0} 入站 · {nodeForwards.length} 线路
              </div>
            </InnerTile>
            <InnerTile>
              <div className="text-[color:var(--xmb-text-muted)]">在线 / 关联用户</div>
              <div className="mt-1 font-mono text-sm tabular-nums">
                {n.onlineCount || 0} / {n.clientCount || 0}
              </div>
            </InnerTile>
          </div>

          {!isExternal ? (
            <InnerTile className="space-y-1.5 p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[color:var(--xmb-text-muted)]">周期流量 / 月度额度</span>
                <span className="font-mono tabular-nums">
                  {SizeFormatter.sizeFormat(used)} /{' '}
                  {n.quotaBytes > 0 ? SizeFormatter.sizeFormat(n.quotaBytes) : '不限'}
                </span>
              </div>
              <MetricBar used={used} total={n.quotaBytes} />
            </InnerTile>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[color:var(--xmb-text)]">
                关联转发线路 ({nodeForwards.length})
              </span>
              <Link
                to={`/nodes/${n.id}/forwards`}
                className="text-[color:var(--xmb-inbound)] hover:underline"
              >
                全部管理
              </Link>
            </div>

            {nodeForwards.length === 0 ? (
              <InnerTile className="py-6 text-center text-xs text-[color:var(--xmb-text-muted)]">
                该节点尚无关联的中转线路
              </InnerTile>
            ) : (
              <div className="space-y-1.5">
                {nodeForwards.map((f) => {
                  const lat = forwardLatencyBadge(f);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onSelectForward(f.id)}
                      className="xmb-inner flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[color:var(--xmb-card-hover)] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium">
                          <span className="font-mono text-[color:var(--xmb-forward)]">
                            :{f.listenPort}
                          </span>
                          <span className="truncate">
                            {f.relayNodeName || `#${f.relayNodeId}`} →{' '}
                            {f.landingNodeName || f.targetHost}
                          </span>
                        </div>
                         <div className="truncate text-[11px] text-[color:var(--xmb-text-muted)]">
                          {f.chainDisplay || f.targetInboundRemark || `${f.targetHost}:${f.targetPort}`}
                        </div>
                      </div>
                      <Badge tone={lat.tone}>{lat.label}</Badge>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </SideDrawer>
    );
  }

  return null;
}
