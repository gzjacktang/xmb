import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Pencil, Plus, RotateCcw, Share2, Trash2 } from 'lucide-react';
import { keys } from '@/api/queryKeys';
import { useForwardsQuery } from '@/api/queries/useForwardsQuery';
import { useInboundOptions } from '@/api/queries/useInboundOptions';
import type { Forward, Node } from '@/generated/zod';
import { HttpUtil, SizeFormatter } from '@/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Modal } from '@/components/ui/dialog';
import { GlassCard, InnerTile } from '@/components/xmb/GlassCard';
import { MetricBar } from '@/components/xmb/MetricBar';
import { SparkBars } from '@/components/xmb/SparkBars';
import {
  Flag,
  forwardLatencyBadge,
  forwardStatusBadge,
} from '@/components/xmb/NodeBadges';
import { ForwardFormDrawer } from '@/features/forwards/ForwardFormDrawer';
import { ForwardLinksModal } from '@/features/forwards/ForwardLinksModal';

export function NodeForwardsTab({
  node,
  nodes,
  onUpdated,
}: {
  node: Node;
  nodes: Node[];
  onUpdated?: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: forwards = [] } = useForwardsQuery();
  const { data: inboundOptions = [] } = useInboundOptions();

  const outgoingForwards = useMemo(
    () => forwards.filter((f) => f.relayNodeId === node.id),
    [forwards, node.id],
  );
  const incomingForwards = useMemo(
    () => forwards.filter((f) => f.landingNodeId === node.id && f.relayNodeId !== node.id),
    [forwards, node.id],
  );

  const nodeFirstInboundId = useMemo(() => {
    const localId = nodes.find((n) => n.mode === 'local')?.id ?? 0;
    return (
      inboundOptions.find((ib) => {
        const nid = ib.nodeId && ib.nodeId > 0 ? ib.nodeId : localId;
        return nid === node.id && ib.protocol !== 'tunnel';
      })?.id ?? 0
    );
  }, [inboundOptions, nodes, node.id]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingForward, setEditingForward] = useState<Forward | null>(null);
  const [presetRelayId, setPresetRelayId] = useState<number | undefined>(undefined);
  const [presetInboundId, setPresetInboundId] = useState<number | undefined>(undefined);
  const [linksForward, setLinksForward] = useState<Forward | null>(null);
  const [deletingForward, setDeletingForward] = useState<Forward | null>(null);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.forwards.root() }),
      queryClient.invalidateQueries({ queryKey: keys.nodes.root() }),
    ]);
    onUpdated?.();
  };

  const toggleEnable = async (f: Forward, next: boolean) => {
    const msg = await HttpUtil.post(`/panel/api/forwards/setEnable/${f.id}`, { enable: next });
    if (msg?.success) await refresh();
  };

  const resetTraffic = async (f: Forward) => {
    const msg = await HttpUtil.post(`/panel/api/forwards/resetTraffic/${f.id}`);
    if (msg?.success) await refresh();
  };

  const confirmDelete = async () => {
    if (!deletingForward) return;
    const msg = await HttpUtil.post(`/panel/api/forwards/del/${deletingForward.id}`);
    if (msg?.success) {
      setDeletingForward(null);
      await refresh();
    }
  };

  const renderCard = (f: Forward, perspective: 'relay' | 'landing') => {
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
    const sparkSamples = (f.probeSamples || []).map((s) => ({ rttMs: s.latencyMs, ok: s.ok }));

    return (
      <GlassCard key={f.id} className="flex flex-col justify-between gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-[color:var(--xmb-card-inner)] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-[color:var(--xmb-forward)]">
                :{f.listenPort}
              </span>
              {perspective === 'relay' ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[color:var(--xmb-text)]">
                  <ArrowRight className="h-3.5 w-3.5 text-[color:var(--xmb-text-muted)]" />
                  <Flag code={f.landingCountryCode} />
                  {f.landingNodeId ? (
                    <Link
                      to={
                        f.targetForwardId
                          ? `/nodes/${f.landingNodeId}/forwards`
                          : `/nodes/${f.landingNodeId}/inbounds`
                      }
                      className="hover:text-[color:var(--xmb-inbound)]"
                    >
                      {f.landingNodeName}
                    </Link>
                  ) : (
                    <span>
                      {f.targetHost}:{f.targetPort}
                    </span>
                  )}
                  {f.targetForwardId ? <Badge tone="amber">多跳</Badge> : null}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[color:var(--xmb-text)]">
                  <Flag code={f.relayCountryCode} />
                  <Link
                    to={`/nodes/${f.relayNodeId}/forwards`}
                    className="hover:text-[color:var(--xmb-inbound)]"
                  >
                    {f.relayNodeName || `#${f.relayNodeId}`}
                  </Link>
                  <ArrowRight className="h-3.5 w-3.5 text-[color:var(--xmb-text-muted)]" />
                  <span>
                    {f.targetForwardId
                      ? `:${f.targetForwardListenPort || f.targetPort}`
                      : f.targetInboundRemark || `:${f.targetPort}`}
                  </span>
                </span>
              )}
              <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--xmb-text-muted)]">
              <span className="uppercase">{f.network}</span>
              <span>·</span>
              <span className="font-mono">
                {f.targetHost}:{f.targetPort}
              </span>
              {f.clientEmail ? <Badge tone="purple">{f.clientEmail}</Badge> : null}
              {f.terminalExternalProtocol ? (
                <Badge tone="purple">{f.terminalExternalProtocol.toUpperCase()}</Badge>
              ) : null}
              {f.targetForwardId && f.chainDisplay ? <span>· {f.chainDisplay}</span> : null}
              {f.subRemark ? <span>· 订阅名：{f.subRemark}</span> : null}
              {f.remark ? <span>· {f.remark}</span> : null}
            </div>
            {f.upstreamBrokenReason ? (
              <div className="text-xs text-[color:var(--xmb-danger)]">{f.upstreamBrokenReason}</div>
            ) : null}
          </div>

          <Switch
            checked={f.enable}
            aria-label={`开关转发端口 ${f.listenPort}`}
            onCheckedChange={(checked) => void toggleEnable(f, checked)}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          {isExternalRelay ? (
            <InnerTile className="col-span-2 flex items-center justify-between">
              <span className="text-[11px] text-[color:var(--xmb-text-muted)]">
                下游参考流量
                {f.downstreamSource ? `（${f.downstreamSource}）` : ''}
              </span>
              <span className="font-mono tabular-nums">
                {f.downstreamSource
                  ? SizeFormatter.sizeFormat(downstreamUsed)
                  : '无受控下游统计'}
              </span>
            </InnerTile>
          ) : (
            <>
              <InnerTile className="space-y-1">
                <div className="flex justify-between text-[11px] tabular-nums">
                  <span className="text-[color:var(--xmb-text-muted)]">流量 / 额度</span>
                  <span>
                    {SizeFormatter.sizeFormat(used)} /{' '}
                    {f.totalBytes > 0 ? SizeFormatter.sizeFormat(f.totalBytes) : '不限'}
                  </span>
                </div>
                <MetricBar used={used} total={f.totalBytes} />
              </InnerTile>

              <InnerTile className="flex items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-[11px] text-[color:var(--xmb-text-muted)]">线路 TCPing</div>
                  <Badge tone={latInfo.tone}>{latInfo.label}</Badge>
                </div>
                <SparkBars samples={sparkSamples} />
              </InnerTile>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-1 border-t border-[color:var(--xmb-border-subtle)] pt-2">
          {hasShareableTarget ? (
            <Button variant="ghost" size="sm" onClick={() => setLinksForward(f)}>
              <Share2 className="h-3.5 w-3.5" />
              中转链接
            </Button>
          ) : null}
          {!isExternalRelay ? (
            <Button variant="ghost" size="sm" onClick={() => void resetTraffic(f)}>
              <RotateCcw className="h-3.5 w-3.5" />
              清零
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditingForward(f);
              setPresetRelayId(undefined);
              setPresetInboundId(undefined);
              setDrawerOpen(true);
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
            编辑
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`删除端口 ${f.listenPort}`}
            onClick={() => setDeletingForward(f)}
          >
            <Trash2 className="h-3.5 w-3.5 text-[color:var(--xmb-danger)]" />
          </Button>
        </div>
      </GlassCard>
    );
  };

  const showRelaySection = true;
  const showLandingSection = true;

  return (
    <div className="space-y-5">
      {showRelaySection ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[color:var(--xmb-text)]">
                {node.mode === 'external'
                  ? `本前置机登记的转发端口 (${outgoingForwards.length})`
                  : `本节点发出的中转转发端口 (${outgoingForwards.length})`}
              </h3>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                {node.mode === 'external'
                  ? '登记你在该前置机上手工配置的转发端口与下一跳目标，自动支持多跳嵌套与订阅入口替换'
                  : '在本节点开启监听端口并通过 Xray tunnel 原样转发至目标落地入站，系统路由自动注入 fwd-* 防分流劫持保护'}
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setEditingForward(null);
                setPresetRelayId(node.id);
                setPresetInboundId(undefined);
                setDrawerOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              在本节点新建转发
            </Button>
          </div>

          {outgoingForwards.length === 0 ? (
            <GlassCard className="py-10 text-center text-xs text-[color:var(--xmb-text-muted)]">
              本节点暂未创建中转转发端口
            </GlassCard>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {outgoingForwards.map((f) => renderCard(f, 'relay'))}
            </div>
          )}
        </div>
      ) : null}

      {showLandingSection ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[color:var(--xmb-text)]">
                转发至本节点入站的中转入口 ({incomingForwards.length})
              </h3>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                其他中转机指向本落地节点入站的线路，已自动展开至关联用户的聚合订阅
              </p>
            </div>
            {nodeFirstInboundId > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingForward(null);
                  setPresetRelayId(undefined);
                  setPresetInboundId(nodeFirstInboundId);
                  setDrawerOpen(true);
                }}
              >
                <Plus className="h-4 w-4" />
                添加指向本节点的中转
              </Button>
            ) : null}
          </div>

          {incomingForwards.length === 0 ? (
            <GlassCard className="py-10 text-center text-xs text-[color:var(--xmb-text-muted)]">
              暂无中转节点转发至本节点，可前往节点图从中转节点拖线到本节点入站
            </GlassCard>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {incomingForwards.map((f) => renderCard(f, 'landing'))}
            </div>
          )}
        </div>
      ) : null}

      <ForwardFormDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        editingForward={editingForward}
        presetRelayNodeId={presetRelayId}
        presetTargetInboundId={presetInboundId}
        nodes={nodes}
        inbounds={inboundOptions}
        forwards={forwards}
        onSaved={() => void refresh()}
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
        description="将从中转节点热移除该 tunnel 入站。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeletingForward(null)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void confirmDelete()}>
              确认删除
            </Button>
          </>
        }
      >
        <p className="text-xs text-[color:var(--xmb-text-muted)]">确认删除此条转发规则吗？</p>
      </Modal>
    </div>
  );
}
