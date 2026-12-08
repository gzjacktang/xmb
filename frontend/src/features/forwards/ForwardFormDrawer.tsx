import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { keys } from '@/api/queryKeys';
import type { InboundOption } from '@/schemas/client';
import type { ClientRecord, Node } from '@/generated/zod';
import { ForwardSchema, type Forward, type ForwardFormInput } from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { parseMsg } from '@/utils/zodValidate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { SideDrawer } from '@/components/ui/drawer';
import { InnerTile } from '@/components/xmb/GlassCard';

const GB_BYTES = 1073741824;

export interface ForwardFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingForward?: Forward | null;
  presetRelayNodeId?: number;
  presetTargetInboundId?: number;
  nodes: Node[];
  inbounds: InboundOption[];
  onSaved?: (saved: Forward) => void;
}

export function ForwardFormDrawer({
  open,
  onOpenChange,
  editingForward,
  presetRelayNodeId,
  presetTargetInboundId,
  nodes,
  inbounds,
  onSaved,
}: ForwardFormDrawerProps) {
  const queryClient = useQueryClient();
  const isEdit = Boolean(editingForward && editingForward.id > 0);

  const clientsQuery = useQuery({
    queryKey: keys.clients.all(),
    enabled: open,
    queryFn: async (): Promise<ClientRecord[]> => {
      const msg = await HttpUtil.get<ClientRecord[]>('/panel/api/clients/list', undefined, {
        silent: true,
      });
      if (!msg?.success || !Array.isArray(msg.obj)) return [];
      return msg.obj;
    },
    staleTime: 15000,
  });

  const sortedRelayNodes = useMemo(() => {
    return [...nodes].sort((a, b) => {
      const aRelay = a.role === 'relay' || a.role === 'both' ? 0 : 1;
      const bRelay = b.role === 'relay' || b.role === 'both' ? 0 : 1;
      if (aRelay !== bRelay) return aRelay - bRelay;
      return a.id - b.id;
    });
  }, [nodes]);

  const nodesById = useMemo(() => {
    const map = new Map<number, Node>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const localNodeId = useMemo(
    () => nodes.find((n) => n.mode === 'local')?.id ?? 0,
    [nodes],
  );

  const selectableInbounds = useMemo(
    () => inbounds.filter((ib) => ib.protocol !== 'tunnel'),
    [inbounds],
  );

  const [relayNodeId, setRelayNodeId] = useState<number>(0);
  const [listenPortText, setListenPortText] = useState<string>('');
  const [network, setNetwork] = useState<'tcp,udp' | 'tcp' | 'udp'>('tcp,udp');
  const [targetMode, setTargetMode] = useState<'inbound' | 'custom'>('inbound');
  const [targetInboundId, setTargetInboundId] = useState<number>(0);
  const [targetHost, setTargetHost] = useState<string>('');
  const [targetPortText, setTargetPortText] = useState<string>('443');
  const [clientId, setClientId] = useState<number>(0);
  const [remark, setRemark] = useState<string>('');
  const [quotaGBText, setQuotaGBText] = useState<string>('0');
  const [expiryInput, setExpiryInput] = useState<string>('');
  const [enable, setEnable] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const initializedSessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null;
      return;
    }

    const sessionKey = editingForward
      ? `edit:${editingForward.id}`
      : `add:${presetRelayNodeId ?? 0}:${presetTargetInboundId ?? 0}`;

    if (initializedSessionRef.current !== sessionKey) {
      initializedSessionRef.current = sessionKey;

      if (editingForward) {
        setRelayNodeId(editingForward.relayNodeId);
        setListenPortText(String(editingForward.listenPort));
        const net =
          editingForward.network === 'tcp' || editingForward.network === 'udp'
            ? editingForward.network
            : 'tcp,udp';
        setNetwork(net);
        if (editingForward.targetInboundId && editingForward.targetInboundId > 0) {
          setTargetMode('inbound');
          setTargetInboundId(editingForward.targetInboundId);
        } else {
          setTargetMode('custom');
          setTargetInboundId(0);
        }
        setTargetHost(editingForward.targetHost || '');
        setTargetPortText(String(editingForward.targetPort || 443));
        setClientId(editingForward.clientId ?? 0);
        setRemark(editingForward.remark || '');
        const gb =
          editingForward.totalBytes > 0
            ? Number((editingForward.totalBytes / GB_BYTES).toFixed(2))
            : 0;
        setQuotaGBText(String(gb));
        setExpiryInput(
          editingForward.expiryTime > 0
            ? dayjs(editingForward.expiryTime).format('YYYY-MM-DDTHH:mm')
            : '',
        );
        setEnable(editingForward.enable);
        return;
      }

      const defaultRelay =
        presetRelayNodeId ||
        sortedRelayNodes.find((n) => n.role === 'relay' || n.role === 'both')?.id ||
        sortedRelayNodes[0]?.id ||
        0;
      const defaultIb =
        presetTargetInboundId ||
        selectableInbounds.find((ib) => {
          const nid = ib.nodeId && ib.nodeId > 0 ? ib.nodeId : localNodeId;
          return nid !== defaultRelay;
        })?.id ||
        selectableInbounds[0]?.id ||
        0;

      setRelayNodeId(defaultRelay);
      setListenPortText('');
      setNetwork('tcp,udp');
      if (defaultIb > 0 || selectableInbounds.length === 0) {
        setTargetMode('inbound');
        setTargetInboundId(defaultIb);
      } else {
        setTargetMode('custom');
        setTargetInboundId(0);
      }
      setTargetHost('');
      setTargetPortText('443');
      setClientId(0);
      setRemark('');
      setQuotaGBText('0');
      setExpiryInput('');
      setEnable(true);
      return;
    }

    if (!editingForward) {
      if (relayNodeId <= 0 && sortedRelayNodes.length > 0) {
        const fallbackRelay =
          presetRelayNodeId ||
          sortedRelayNodes.find((n) => n.role === 'relay' || n.role === 'both')?.id ||
          sortedRelayNodes[0]?.id ||
          0;
        if (fallbackRelay > 0) {
          setRelayNodeId(fallbackRelay);
        }
      }
      if (targetMode === 'inbound' && targetInboundId <= 0 && selectableInbounds.length > 0) {
        const effectiveRelay =
          relayNodeId > 0
            ? relayNodeId
            : presetRelayNodeId ||
              sortedRelayNodes.find((n) => n.role === 'relay' || n.role === 'both')?.id ||
              sortedRelayNodes[0]?.id ||
              0;
        const fallbackIb =
          presetTargetInboundId ||
          selectableInbounds.find((ib) => {
            const nid = ib.nodeId && ib.nodeId > 0 ? ib.nodeId : localNodeId;
            return nid !== effectiveRelay;
          })?.id ||
          selectableInbounds[0]?.id ||
          0;
        if (fallbackIb > 0) {
          setTargetInboundId(fallbackIb);
        }
      }
    }
  }, [
    open,
    editingForward,
    presetRelayNodeId,
    presetTargetInboundId,
    sortedRelayNodes,
    selectableInbounds,
    localNodeId,
    relayNodeId,
    targetMode,
    targetInboundId,
  ]);

  const selectedInboundPreview = useMemo(() => {
    if (targetMode !== 'inbound' || targetInboundId <= 0) return null;
    const ib = selectableInbounds.find((item) => item.id === targetInboundId);
    if (!ib) return null;
    const nid = ib.nodeId && ib.nodeId > 0 ? ib.nodeId : localNodeId;
    const landingNode = nodesById.get(nid);
    const host =
      (ib.shareAddrStrategy === 'custom' && ib.shareAddr) ||
      ib.nodeAddress ||
      landingNode?.publicHost ||
      landingNode?.address ||
      landingNode?.remoteIp ||
      '待设置对外地址';
    const protocol = (ib.protocol || 'vless').toUpperCase();
    return {
      nodeName: landingNode?.name || '主控',
      inboundLabel: ib.remark || ib.tag || `:${ib.port ?? 0}`,
      endpoint: `${host}:${ib.port ?? 0}`,
      protocol,
    };
  }, [targetMode, targetInboundId, selectableInbounds, localNodeId, nodesById]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (relayNodeId <= 0) {
      getMessage().error('请选择中转节点');
      return;
    }
    const listenPort = listenPortText.trim() === '' ? 0 : Number(listenPortText);
    if (Number.isNaN(listenPort) || listenPort < 0 || listenPort > 65535) {
      getMessage().error('监听端口需留空自动分配或填写 1–65535');
      return;
    }
    if (targetMode === 'inbound' && targetInboundId <= 0) {
      getMessage().error('请选择目标落地入站');
      return;
    }
    if (targetMode === 'custom') {
      const p = Number(targetPortText);
      if (!targetHost.trim() || Number.isNaN(p) || p < 1 || p > 65535) {
        getMessage().error('请填写有效的外部目标地址和端口');
        return;
      }
    }

    const gbVal = Number(quotaGBText || '0');
    const totalBytes = gbVal > 0 ? Math.round(gbVal * GB_BYTES) : 0;
    const expiryTime = expiryInput ? dayjs(expiryInput).valueOf() : 0;

    const payload: ForwardFormInput = {
      relayNodeId,
      listenPort,
      network,
      targetInboundId: targetMode === 'inbound' ? targetInboundId : null,
      targetHost: targetMode === 'custom' ? targetHost.trim() : '',
      targetPort: targetMode === 'custom' ? Number(targetPortText) : 0,
      remark: remark.trim(),
      clientId: clientId > 0 ? clientId : null,
      totalBytes,
      expiryTime,
      enable,
    };

    setSubmitting(true);
    try {
      const url = isEdit
        ? `/panel/api/forwards/update/${editingForward!.id}`
        : '/panel/api/forwards/add';
      const msg = await HttpUtil.post(url, payload);
      if (!msg?.success) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.forwards.root() }),
        queryClient.invalidateQueries({ queryKey: keys.nodes.root() }),
      ]);
      if (msg.obj) {
        const parsed = parseMsg(msg, ForwardSchema, 'forwards/save');
        if (parsed.obj) onSaved?.(parsed.obj);
      }
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `编辑中转端口 · :${editingForward?.listenPort}` : '新建中转转发端口'}
      description="在中转节点生成 Xray tunnel 入站并保护直连出站，自动同步至关联用户的订阅链接。"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" form="xmb-forward-form" disabled={submitting}>
            {submitting ? '正在保存并下发…' : isEdit ? '保存变更' : '创建并热更新'}
          </Button>
        </>
      }
    >
      <form id="xmb-forward-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="fwd-relay-node" className="block text-xs font-medium text-[color:var(--xmb-text)]">
            中转入口节点
          </label>
          <NativeSelect
            id="fwd-relay-node"
            value={String(relayNodeId)}
            onChange={(e) => setRelayNodeId(Number(e.target.value))}
          >
            <option value="0" disabled>
              请选择中转节点
            </option>
            {sortedRelayNodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name} ({n.role === 'relay' ? '中转' : n.role === 'both' ? '混合' : '落地'} ·{' '}
                {n.publicHost || n.address || '本机'})
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="fwd-listen-port" className="block text-xs font-medium text-[color:var(--xmb-text)]">
              中转监听端口（留空自动分配）
            </label>
            <Input
              id="fwd-listen-port"
              type="number"
              min={0}
              max={65535}
              value={listenPortText}
              onChange={(e) => setListenPortText(e.target.value)}
              placeholder="留空自动分配 30000+"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="fwd-network" className="block text-xs font-medium text-[color:var(--xmb-text)]">
              转发传输层协议
            </label>
            <NativeSelect
              id="fwd-network"
              value={network}
              onChange={(e) => setNetwork(e.target.value as 'tcp,udp' | 'tcp' | 'udp')}
            >
              <option value="tcp,udp">TCP + UDP（推荐）</option>
              <option value="tcp">仅 TCP</option>
              <option value="udp">仅 UDP</option>
            </NativeSelect>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[color:var(--xmb-text)]">转发目标</span>
            <div className="xmb-inner inline-flex p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTargetMode('inbound')}
                className={`rounded-md px-2.5 py-1 cursor-pointer ${
                  targetMode === 'inbound'
                    ? 'bg-[color:var(--xmb-card-solid)] font-medium text-[color:var(--xmb-text)]'
                    : 'text-[color:var(--xmb-text-muted)]'
                }`}
              >
                关联落地入站
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('custom')}
                className={`rounded-md px-2.5 py-1 cursor-pointer ${
                  targetMode === 'custom'
                    ? 'bg-[color:var(--xmb-card-solid)] font-medium text-[color:var(--xmb-text)]'
                    : 'text-[color:var(--xmb-text-muted)]'
                }`}
              >
                自定义外部目标
              </button>
            </div>
          </div>

          {targetMode === 'inbound' ? (
            <div className="space-y-2">
              <NativeSelect
                aria-label="选择目标落地入站"
                value={String(targetInboundId)}
                onChange={(e) => setTargetInboundId(Number(e.target.value))}
              >
                <option value="0" disabled>
                  请选择落地入站
                </option>
                {selectableInbounds.map((ib) => {
                  const nid = ib.nodeId && ib.nodeId > 0 ? ib.nodeId : localNodeId;
                  const ln = nodesById.get(nid);
                  return (
                    <option key={ib.id} value={ib.id}>
                      [{ln?.name || '主控'}] {ib.remark || ib.tag || `#${ib.id}`} (:{ib.port ?? 0} ·{' '}
                      {(ib.protocol || 'vless').toUpperCase()})
                    </option>
                  );
                })}
              </NativeSelect>

              {selectedInboundPreview ? (
                <InnerTile className="flex items-center justify-between px-3 py-2 text-xs">
                  <span className="text-[color:var(--xmb-text-muted)]">
                    自动解析落地目标（{selectedInboundPreview.nodeName} ·{' '}
                    {selectedInboundPreview.protocol}）
                  </span>
                  <code className="font-mono text-[color:var(--xmb-inbound)]">
                    {selectedInboundPreview.endpoint}
                  </code>
                </InnerTile>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2 space-y-1">
                <label htmlFor="fwd-target-host" className="block text-[11px] text-[color:var(--xmb-text-muted)]">
                  目标域名或 IP
                </label>
                <Input
                  id="fwd-target-host"
                  value={targetHost}
                  onChange={(e) => setTargetHost(e.target.value)}
                  placeholder="jp1.example.com 或 198.51.100.10"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="fwd-target-port" className="block text-[11px] text-[color:var(--xmb-text-muted)]">
                  目标端口
                </label>
                <Input
                  id="fwd-target-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={targetPortText}
                  onChange={(e) => setTargetPortText(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="fwd-client-id" className="block text-xs font-medium text-[color:var(--xmb-text)]">
              归属用户（订阅可见范围）
            </label>
            <NativeSelect
              id="fwd-client-id"
              value={String(clientId)}
              onChange={(e) => setClientId(Number(e.target.value))}
            >
              <option value="0">共享（所有挂载该入站的用户）</option>
              {(clientsQuery.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  专属 · {c.email}
                </option>
              ))}
            </NativeSelect>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="fwd-remark" className="block text-xs font-medium text-[color:var(--xmb-text)]">
              备注标签
            </label>
            <Input
              id="fwd-remark"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="例如：VIP 独享端口"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="fwd-quota-gb" className="block text-xs font-medium text-[color:var(--xmb-text)]">
              端口流量限额（GB，0 为不限）
            </label>
            <Input
              id="fwd-quota-gb"
              type="number"
              min={0}
              step="0.5"
              value={quotaGBText}
              onChange={(e) => setQuotaGBText(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="fwd-expiry" className="block text-xs font-medium text-[color:var(--xmb-text)]">
                到期时间
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setExpiryInput(dayjs().add(30, 'day').format('YYYY-MM-DDTHH:mm'))
                  }
                  className="text-[11px] text-[color:var(--xmb-inbound)] hover:underline cursor-pointer"
                >
                  +30 天
                </button>
                {expiryInput ? (
                  <button
                    type="button"
                    onClick={() => setExpiryInput('')}
                    className="text-[11px] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)] hover:underline cursor-pointer"
                  >
                    清空（永久）
                  </button>
                ) : null}
              </div>
            </div>
            {expiryInput ? (
              <Input
                id="fwd-expiry"
                type="datetime-local"
                value={expiryInput}
                onChange={(e) => setExpiryInput(e.target.value)}
              />
            ) : (
              <button
                id="fwd-expiry"
                type="button"
                onClick={() =>
                  setExpiryInput(dayjs().add(30, 'day').format('YYYY-MM-DDTHH:mm'))
                }
                className="flex h-9 w-full items-center justify-between rounded-[10px] border border-[color:var(--xmb-border)] bg-[color:var(--xmb-card-solid)] px-3 text-left text-xs text-[color:var(--xmb-text-muted)] hover:border-[color:var(--xmb-inbound)]/60 cursor-pointer"
              >
                <span>永久有效（不过期）</span>
                <span className="text-[11px] text-[color:var(--xmb-inbound)]">点击指定时间</span>
              </button>
            )}
          </div>
        </div>

        <InnerTile className="flex items-center justify-between px-3.5 py-2.5">
          <div>
            <div className="text-xs font-medium text-[color:var(--xmb-text)]">立即启用此转发端口</div>
            <div className="text-[11px] text-[color:var(--xmb-text-muted)]">
              开启后自动下发至中转节点并纳入防火墙自动放行与 30s 线路探测
            </div>
          </div>
          <Switch
            checked={enable}
            aria-label="立即启用转发端口"
            onCheckedChange={setEnable}
          />
        </InnerTile>
      </form>
    </SideDrawer>
  );
}
