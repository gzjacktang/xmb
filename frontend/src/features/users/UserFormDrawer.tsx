import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { SideDrawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import type { ExternalLinkInput } from '@/hooks/useClients';
import {
  hasForbiddenClientChars,
  type ClientHydrate,
  type ClientRecord,
  type InboundOption,
} from '@/schemas/client';
import { RandomUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';

const ONE_GB = 1024 * 1024 * 1024;

function bytesToGBString(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '0';
  return String(Math.round((bytes / ONE_GB) * 100) / 100);
}

function toLocalDateInput(ms: number | undefined): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface UserSaveInput {
  isEdit: boolean;
  originalEmail: string;
  clientPayload: Record<string, unknown>;
  inboundIds: number[];
  attachIds: number[];
  detachIds: number[];
  externalLinks: ExternalLinkInput[];
}

export interface UserFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'add' | 'edit';
  client: ClientRecord | null;
  hydrated: ClientHydrate | null;
  inbounds: InboundOption[];
  onSave: (input: UserSaveInput) => Promise<boolean>;
}

export function UserFormDrawer({
  open,
  onOpenChange,
  mode,
  client,
  hydrated,
  inbounds,
  onSave,
}: UserFormDrawerProps) {
  const isEdit = mode === 'edit' && client != null;
  const { data: nodes = [] } = useNodesQuery();

  const nodeMap = useMemo(() => {
    const m = new Map<number, string>();
    for (const n of nodes) {
      m.set(n.id, n.name);
    }
    return m;
  }, [nodes]);

  const localMasterId = useMemo(
    () => nodes.find((n) => n.mode === 'local')?.id ?? 0,
    [nodes],
  );

  const [email, setEmail] = useState('');
  const [subId, setSubId] = useState('');
  const [uuid, setUuid] = useState('');
  const [password, setPassword] = useState('');
  const [flow, setFlow] = useState('');
  const [totalGB, setTotalGB] = useState('0');
  const [expiryDateStr, setExpiryDateStr] = useState('');
  const [resetDays, setResetDays] = useState('0');
  const [limitIp, setLimitIp] = useState('0');
  const [comment, setComment] = useState('');
  const [enable, setEnable] = useState(true);
  const [selectedInboundIds, setSelectedInboundIds] = useState<number[]>([]);
  const [externalLinks, setExternalLinks] = useState<ExternalLinkInput[]>([]);
  const [newExtLinksText, setNewExtLinksText] = useState('');
  const [saving, setSaving] = useState(false);
  const initializedSessionRef = useRef<string | null>(null);
  const seededAddInboundsRef = useRef(false);

  const initialInboundIds = useMemo(
    () => hydrated?.inboundIds ?? client?.inboundIds ?? [],
    [hydrated, client],
  );

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null;
      seededAddInboundsRef.current = false;
      return;
    }
    const sessionKey = isEdit
      ? `edit:${client?.email ?? ''}:${hydrated ? 'hydrated' : 'base'}`
      : 'add';
    if (initializedSessionRef.current === sessionKey) {
      if (!isEdit && !seededAddInboundsRef.current && inbounds.length > 0) {
        seededAddInboundsRef.current = true;
        setSelectedInboundIds(inbounds.map((ib) => ib.id));
      }
      return;
    }
    initializedSessionRef.current = sessionKey;
    seededAddInboundsRef.current = !isEdit && inbounds.length > 0;

    const src = hydrated?.client ?? client;
    if (isEdit && src) {
      setEmail(src.email || '');
      setSubId(src.subId || '');
      setUuid(src.uuid || RandomUtil.randomUUID());
      setPassword(src.password || RandomUtil.randomShadowsocksPassword());
      setFlow(src.flow || '');
      setTotalGB(bytesToGBString(src.totalGB));
      setExpiryDateStr(toLocalDateInput(src.expiryTime));
      setResetDays(String(src.reset || 0));
      setLimitIp(String(src.limitIp || 0));
      setComment(src.comment || '');
      setEnable(src.enable ?? true);
      setSelectedInboundIds(initialInboundIds);
      setExternalLinks(
        (hydrated?.externalLinks ?? []).map((item) => ({
          kind: 'link',
          value: item.value,
          remark: item.remark || '',
        })),
      );
      setNewExtLinksText('');
    } else {
      setEmail(`u-${RandomUtil.randomLowerAndNum(6)}`);
      setSubId(RandomUtil.randomLowerAndNum(16));
      setUuid(RandomUtil.randomUUID());
      setPassword(RandomUtil.randomShadowsocksPassword());
      setFlow('xtls-rprx-vision');
      setTotalGB('0');
      setExpiryDateStr('');
      setResetDays('0');
      setLimitIp('0');
      setComment('');
      setEnable(true);
      setSelectedInboundIds(inbounds.map((ib) => ib.id));
      setExternalLinks([]);
      setNewExtLinksText('');
    }
  }, [open, isEdit, client, hydrated, initialInboundIds, inbounds]);

  const groupedInbounds = useMemo(() => {
    const groups = new Map<string, InboundOption[]>();
    for (const ib of inbounds) {
      const nid = ib.nodeId && ib.nodeId > 0 ? ib.nodeId : localMasterId;
      const nodeName = (nid && nodeMap.get(nid)) || '主控';
      const arr = groups.get(nodeName) ?? [];
      arr.push(ib);
      groups.set(nodeName, arr);
    }
    return Array.from(groups.entries());
  }, [inbounds, nodeMap, localMasterId]);

  const toggleInbound = (id: number) => {
    setSelectedInboundIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const appendNewExternalLinks = () => {
    const lines = newExtLinksText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#'));
    if (lines.length === 0) return;
    const invalid = lines.find((l) => !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(l));
    if (invalid) {
      getMessage().error(`无效的分享链接格式: ${invalid}`);
      return;
    }
    setExternalLinks((prev) => [
      ...prev,
      ...lines.map((val) => ({ kind: 'link' as const, value: val, remark: '' })),
    ]);
    setNewExtLinksText('');
  };

  const handleSubmit = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail || hasForbiddenClientChars(cleanEmail)) {
      getMessage().error('用户标识不能为空，且不能包含空格或斜杠');
      return;
    }
    const cleanSub = subId.trim() || RandomUtil.randomLowerAndNum(16);
    if (hasForbiddenClientChars(cleanSub)) {
      getMessage().error('订阅标识不能包含空格或斜杠');
      return;
    }

    const gbNum = Math.max(0, Number(totalGB) || 0);
    const totalBytes = Math.round(gbNum * ONE_GB);
    const expiryMs = expiryDateStr
      ? new Date(`${expiryDateStr}T23:59:59`).getTime()
      : 0;

    const clientPayload: Record<string, unknown> = {
      email: cleanEmail,
      id: uuid.trim() || RandomUtil.randomUUID(),
      password: password.trim() || RandomUtil.randomShadowsocksPassword(),
      auth: password.trim().slice(0, 16) || RandomUtil.randomLowerAndNum(12),
      flow: flow.trim(),
      security: 'auto',
      subId: cleanSub,
      totalGB: totalBytes,
      expiryTime: Number.isFinite(expiryMs) && expiryMs > 0 ? expiryMs : 0,
      reset: Math.max(0, Math.trunc(Number(resetDays) || 0)),
      limitIp: Math.max(0, Math.trunc(Number(limitIp) || 0)),
      comment: comment.trim(),
      enable,
    };

    const prevSet = new Set(initialInboundIds);
    const nextSet = new Set(selectedInboundIds);
    const attachIds = selectedInboundIds.filter((id) => !prevSet.has(id));
    const detachIds = initialInboundIds.filter((id) => !nextSet.has(id));

    const cleanedExtLinks = externalLinks
      .map((row) => ({
        kind: 'link' as const,
        value: row.value.trim(),
        remark: row.remark.trim(),
      }))
      .filter((row) => row.value !== '');
    if (newExtLinksText.trim()) {
      const extraLines = newExtLinksText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l !== '' && !l.startsWith('#'));
      const bad = extraLines.find((l) => !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(l));
      if (bad) {
        getMessage().error(`无效的分享链接格式: ${bad}`);
        return;
      }
      for (const val of extraLines) {
        cleanedExtLinks.push({ kind: 'link', value: val, remark: '' });
      }
    }

    setSaving(true);
    try {
      const ok = await onSave({
        isEdit,
        originalEmail: client?.email || cleanEmail,
        clientPayload,
        inboundIds: selectedInboundIds,
        attachIds,
        detachIds,
        externalLinks: cleanedExtLinks,
      });
      if (ok) onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `编辑用户 · ${client?.email ?? ''}` : '新增全局订阅用户'}
      description="单个用户自动持有统一 UUID、密码与订阅 ID，勾选任意节点的入站即可一键下发并聚合成一条订阅。"
      widthClassName="max-w-xl"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={saving} onClick={handleSubmit}>
            {saving ? '正在保存…' : isEdit ? '保存用户' : '创建用户'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              用户标识 (Email) *
            </span>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alice"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              订阅后缀 SubID
            </span>
            <div className="flex gap-1.5">
              <Input
                value={subId}
                onChange={(e) => setSubId(e.target.value)}
                className="font-mono text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label="随机生成订阅ID"
                onClick={() => setSubId(RandomUtil.randomLowerAndNum(16))}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              UUID（VLESS / VMess）
            </span>
            <div className="flex gap-1.5">
              <Input
                value={uuid}
                onChange={(e) => setUuid(e.target.value)}
                className="font-mono text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label="随机生成UUID"
                onClick={() => setUuid(RandomUtil.randomUUID())}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              VLESS Flow 流控
            </span>
            <NativeSelect value={flow} onChange={(e) => setFlow(e.target.value)}>
              <option value="xtls-rprx-vision">xtls-rprx-vision（TCP+REALITY/TLS 推荐）</option>
              <option value="">无流控（XHTTP / WS / gRPC）</option>
            </NativeSelect>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs text-[color:var(--xmb-text-muted)]">
              总流量限额（GB，0 为不限）
            </span>
            <Input
              type="number"
              min={0}
              step="0.1"
              value={totalGB}
              onChange={(e) => setTotalGB(e.target.value)}
              className="tabular-nums"
            />
          </label>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">到期日期</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = new Date(Date.now() + 30 * 86400 * 1000);
                    setExpiryDateStr(toLocalDateInput(next.getTime()));
                  }}
                  className="text-[11px] text-[color:var(--xmb-inbound)] hover:underline cursor-pointer"
                >
                  +30 天
                </button>
                {expiryDateStr ? (
                  <button
                    type="button"
                    onClick={() => setExpiryDateStr('')}
                    className="text-[11px] text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)] hover:underline cursor-pointer"
                  >
                    清空（长期）
                  </button>
                ) : null}
              </div>
            </div>
            {expiryDateStr ? (
              <Input
                type="date"
                aria-label="到期日期"
                value={expiryDateStr}
                onChange={(e) => setExpiryDateStr(e.target.value)}
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  const next = new Date(Date.now() + 30 * 86400 * 1000);
                  setExpiryDateStr(toLocalDateInput(next.getTime()));
                }}
                className="flex h-9 w-full items-center justify-between rounded-[10px] border border-[color:var(--xmb-border)] bg-[color:var(--xmb-card-solid)] px-3 text-left text-xs text-[color:var(--xmb-text-muted)] hover:border-[color:var(--xmb-inbound)]/60 cursor-pointer"
              >
                <span>长期有效（不过期）</span>
                <span className="text-[11px] text-[color:var(--xmb-inbound)]">点击指定日期</span>
              </button>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-[color:var(--xmb-text-muted)]">
              自动重置周期（天，0 不重置）
            </span>
            <Input
              type="number"
              min={0}
              value={resetDays}
              onChange={(e) => setResetDays(e.target.value)}
              className="tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs text-[color:var(--xmb-text-muted)]">
              同时在线 IP 上限（0 不限）
            </span>
            <Input
              type="number"
              min={0}
              value={limitIp}
              onChange={(e) => setLimitIp(e.target.value)}
              className="tabular-nums"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">备注</span>
          <Input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="可选备注信息"
          />
        </label>

        <div className="xmb-inner space-y-2.5 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[color:var(--xmb-text)]">
              挂载节点入站（已选 {selectedInboundIds.length}/{inbounds.length}）
            </span>
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSelectedInboundIds(inbounds.map((ib) => ib.id))}
                className="text-[color:var(--xmb-inbound)] hover:underline cursor-pointer"
              >
                全选
              </button>
              <button
                type="button"
                onClick={() => setSelectedInboundIds([])}
                className="text-[color:var(--xmb-text-muted)] hover:underline cursor-pointer"
              >
                清空
              </button>
            </div>
          </div>

          {groupedInbounds.length === 0 ? (
            <div className="py-3 text-center text-xs text-[color:var(--xmb-text-muted)]">
              暂无可用入站，可先直接创建用户，后续再前往「节点」新建入站并挂载
            </div>
          ) : (
            <div className="max-h-52 space-y-2.5 overflow-y-auto pr-1">
              {groupedInbounds.map(([nodeName, list]) => (
                <div key={nodeName} className="space-y-1">
                  <div className="text-[11px] font-medium text-[color:var(--xmb-text-muted)]">
                    {nodeName}
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {list.map((ib) => {
                      const checked = selectedInboundIds.includes(ib.id);
                      return (
                        <label
                          key={ib.id}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'border-[color:var(--xmb-inbound)]/50 bg-[color:var(--xmb-inbound)]/10'
                              : 'border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleInbound(ib.id)}
                            className="accent-[color:var(--xmb-inbound)]"
                          />
                          <span className="truncate font-medium">
                            {ib.remark || ib.tag || `:${ib.port}`}
                          </span>
                          <span className="ml-auto font-mono text-[11px] text-[color:var(--xmb-text-muted)]">
                            {(ib.protocol || '').toUpperCase()} :{ib.port}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="xmb-inner space-y-2.5 p-3.5">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-[color:var(--xmb-text)]">
                自定义外部节点链接（{externalLinks.length}）
              </div>
              <div className="text-[11px] text-[color:var(--xmb-text-muted)]">
                粘贴单条或多行 ss://、vless:// 等外部直连链接，将原样合并到该用户的订阅并在订阅预览中参与排序
              </div>
            </div>
          </div>

          {externalLinks.length > 0 ? (
            <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
              {externalLinks.map((item, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-1.5 rounded-lg border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card)] p-2 sm:grid-cols-12"
                >
                  <Input
                    value={item.remark}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExternalLinks((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, remark: val } : r)),
                      );
                    }}
                    placeholder="自定义订阅名（留空用原名）"
                    className="h-8 text-xs sm:col-span-4"
                  />
                  <div className="flex items-center gap-1.5 sm:col-span-8">
                    <Input
                      value={item.value}
                      onChange={(e) => {
                        const val = e.target.value;
                        setExternalLinks((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, value: val } : r)),
                        );
                      }}
                      placeholder="vless://... 或 ss://..."
                      className="h-8 font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`删除外部链接 ${idx + 1}`}
                      onClick={() =>
                        setExternalLinks((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[color:var(--xmb-danger)]" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Textarea
              rows={2}
              value={newExtLinksText}
              onChange={(e) => setNewExtLinksText(e.target.value)}
              placeholder="粘贴一条或多行 ss://、vless://、trojan://、vmess:// 链接…"
              className="font-mono text-xs"
            />
            {newExtLinksText.trim() ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={appendNewExternalLinks}
                >
                  <Plus className="h-3.5 w-3.5" />
                  加入列表
                </Button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="xmb-inner flex items-center justify-between px-3.5 py-2.5">
          <div>
            <div className="text-sm font-medium text-[color:var(--xmb-text)]">启用该用户</div>
            <div className="text-xs text-[color:var(--xmb-text-muted)]">停用后所有节点立即拒绝连接</div>
          </div>
          <Switch checked={enable} onCheckedChange={setEnable} aria-label="启用该用户" />
        </div>
      </div>
    </SideDrawer>
  );
}
