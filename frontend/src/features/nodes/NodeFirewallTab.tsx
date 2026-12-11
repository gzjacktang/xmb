import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  ApplyResult,
  FirewallRule,
  Node,
  NodeFirewallView,
  RuleEntry,
} from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Modal } from '@/components/ui/dialog';
import { GlassCard, InnerTile } from '@/components/xmb/GlassCard';
import { ConfirmCountdownBanner } from '@/components/xmb/ConfirmCountdownBanner';

interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
}

function computeRulesetDiff(applied: string, desired: string): DiffLine[] {
  const oldLines = applied.trim() ? applied.trim().split('\n') : [];
  const newLines = desired.trim() ? desired.trim().split('\n') : [];
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);

  const out: DiffLine[] = [];
  for (const line of oldLines) {
    if (!newSet.has(line)) {
      out.push({ kind: 'remove', text: line });
    }
  }
  for (const line of newLines) {
    if (oldSet.has(line)) {
      out.push({ kind: 'same', text: line });
    } else {
      out.push({ kind: 'add', text: line });
    }
  }
  return out;
}

function formatPortSpan(from: number, to: number): string {
  if (!from || from <= 0) return '全部端口';
  if (!to || to <= from) return String(from);
  return `${from}-${to}`;
}

function renderRuleSummary(entry: RuleEntry): string {
  const protoLabel =
    entry.proto === 'both' ? 'TCP+UDP' : (entry.proto || 'tcp').toUpperCase();
  const redirectLabel =
    entry.redirectToPort && entry.redirectToPort > 0
      ? ` · 重定向 → :${entry.redirectToPort}`
      : '';
  const srcLabel = entry.source ? `来源 ${entry.source}` : '任意来源';
  return `${protoLabel} · 端口 ${formatPortSpan(entry.portFrom, entry.portTo)}${redirectLabel} · ${srcLabel}`;
}

interface ReservedPortSpan {
  proto: 'tcp' | 'udp' | 'both';
  portFrom: number;
  portTo: number;
}

function normalizeFwProto(proto: string | undefined): 'tcp' | 'udp' | 'both' {
  const lower = (proto || 'tcp').toLowerCase().trim();
  if (lower === 'udp') return 'udp';
  if (lower === 'both') return 'both';
  return 'tcp';
}

function protosOverlap(a: 'tcp' | 'udp' | 'both', b: 'tcp' | 'udp' | 'both'): boolean {
  if (a === 'both' || b === 'both') return true;
  return a === b;
}

function collectRuleEntrySpans(entries: RuleEntry[]): ReservedPortSpan[] {
  const spans: ReservedPortSpan[] = [];
  for (const entry of entries) {
    if (!entry.portFrom || entry.portFrom < 1 || entry.portFrom > 65535) continue;
    const to = Math.min(65535, Math.max(entry.portFrom, entry.portTo || entry.portFrom));
    spans.push({
      proto: normalizeFwProto(entry.proto),
      portFrom: entry.portFrom,
      portTo: to,
    });
  }
  return spans;
}

function findReservedPortConflict(
  proto: 'tcp' | 'udp' | 'both',
  portFrom: number,
  portTo: number,
  safetySpans: ReservedPortSpan[],
  autoSpans: ReservedPortSpan[],
): { port: number; groupName: string } | null {
  if (portFrom < 1) return null;
  const end = Math.max(portFrom, portTo);
  let safetyHit = 0;
  for (const sp of safetySpans) {
    if (!protosOverlap(proto, sp.proto)) continue;
    const start = Math.max(portFrom, sp.portFrom);
    const finish = Math.min(end, sp.portTo);
    if (start <= finish && (safetyHit === 0 || start < safetyHit)) {
      safetyHit = start;
    }
  }
  if (safetyHit > 0) {
    return { port: safetyHit, groupName: '保护组' };
  }
  let autoHit = 0;
  for (const sp of autoSpans) {
    if (!protosOverlap(proto, sp.proto)) continue;
    const start = Math.max(portFrom, sp.portFrom);
    const finish = Math.min(end, sp.portTo);
    if (start <= finish && (autoHit === 0 || start < autoHit)) {
      autoHit = start;
    }
  }
  if (autoHit > 0) {
    return { port: autoHit, groupName: '自动关联组' };
  }
  return null;
}

export interface NodeFirewallTabProps {
  node: Node;
  onUpdated: () => void;
}

export function NodeFirewallTab({ node, onUpdated }: NodeFirewallTabProps) {
  const queryClient = useQueryClient();

  const fwQuery = useQuery({
    queryKey: ['nodes', 'firewall', node.id],
    queryFn: async (): Promise<NodeFirewallView | null> => {
      const msg = await HttpUtil.get<NodeFirewallView>(
        `/panel/api/nodes/firewall/${node.id}`,
        undefined,
        { silent: true },
      );
      if (!msg.success || !msg.obj) return null;
      return msg.obj;
    },
    refetchInterval: (query) => (query.state.data?.pending ? 3000 : false),
  });

  const view = fwQuery.data;

  const [sshPortInput, setSshPortInput] = useState('22');
  const [rollbackSecs, setRollbackSecs] = useState('60');
  const [savingSettings, setSavingSettings] = useState(false);
  const [applying, setApplying] = useState(false);
  const [takingOver, setTakingOver] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [showFullDesired, setShowFullDesired] = useState(false);

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<FirewallRule | null>(null);
  const [ruleAction, setRuleAction] = useState<'accept' | 'drop'>('accept');
  const [ruleProto, setRuleProto] = useState<'tcp' | 'udp' | 'both'>('tcp');
  const [rulePortFrom, setRulePortFrom] = useState('8080');
  const [rulePortTo, setRulePortTo] = useState('8080');
  const [ruleSource, setRuleSource] = useState('');
  const [ruleRemark, setRuleRemark] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  useEffect(() => {
    if (view?.fwSshPort) {
      setSshPortInput(String(view.fwSshPort));
    }
  }, [view?.fwSshPort]);

  const invalidateFw = () => {
    void queryClient.invalidateQueries({ queryKey: ['nodes', 'firewall', node.id] });
    onUpdated();
  };

  const updateSettings = async (patch: Record<string, unknown>): Promise<boolean> => {
    setSavingSettings(true);
    try {
      const msg = await HttpUtil.post(`/panel/api/nodes/firewall/settings/${node.id}`, patch, {
        silent: true,
      });
      if (msg.success) {
        invalidateFw();
        return true;
      }
      getMessage().error(msg.msg || '更新防火墙设置失败');
      return false;
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSshPort = async (overridePort?: number) => {
    const portNum = Math.trunc(Number(overridePort ?? sshPortInput) || 0);
    if (portNum < 1 || portNum > 65535) {
      getMessage().error('SSH 端口必须在 1–65535 之间');
      return;
    }
    const ok = await updateSettings({ fwSshPort: portNum });
    if (ok) {
      setSshPortInput(String(portNum));
      getMessage().success(`已将保护组 SSH 端口设为 ${portNum}`);
    }
  };

  const safetySpans = useMemo(
    () => collectRuleEntrySpans(view?.safetyRules ?? []),
    [view?.safetyRules],
  );
  const autoSpans = useMemo(
    () => collectRuleEntrySpans(view?.autoRules ?? []),
    [view?.autoRules],
  );

  const modalPortConflict = useMemo(() => {
    const pFrom = Math.trunc(Number(rulePortFrom) || 0);
    const pTo = rulePortTo.trim() ? Math.trunc(Number(rulePortTo) || 0) : pFrom;
    if (pFrom < 1 || pFrom > 65535 || pTo < pFrom || pTo > 65535) return null;
    return findReservedPortConflict(ruleProto, pFrom, pTo, safetySpans, autoSpans);
  }, [ruleProto, rulePortFrom, rulePortTo, safetySpans, autoSpans]);

  const openAddRule = () => {
    let defaultPort = 8080;
    while (
      defaultPort < 65535 &&
      findReservedPortConflict('tcp', defaultPort, defaultPort, safetySpans, autoSpans)
    ) {
      defaultPort += 1;
    }
    setEditingRule(null);
    setRuleAction('accept');
    setRuleProto('tcp');
    setRulePortFrom(String(defaultPort));
    setRulePortTo(String(defaultPort));
    setRuleSource('');
    setRuleRemark('');
    setRuleModalOpen(true);
  };

  const openEditRule = (rule: FirewallRule) => {
    setEditingRule(rule);
    setRuleAction(rule.action === 'drop' ? 'drop' : 'accept');
    setRuleProto(
      rule.proto === 'udp' || rule.proto === 'both' ? rule.proto : 'tcp',
    );
    setRulePortFrom(String(rule.portFrom || 0));
    setRulePortTo(String(rule.portTo || rule.portFrom || 0));
    setRuleSource(rule.source || '');
    setRuleRemark(rule.remark || '');
    setRuleModalOpen(true);
  };

  const handleSaveRule = async () => {
    const pFrom = Math.trunc(Number(rulePortFrom) || 0);
    const pTo = rulePortTo.trim() ? Math.trunc(Number(rulePortTo) || 0) : pFrom;
    if (pFrom < 0 || pFrom > 65535 || pTo < pFrom || pTo > 65535) {
      getMessage().error('请填写合法的端口范围（1–65535）');
      return;
    }
    const conflict = findReservedPortConflict(ruleProto, pFrom, pTo, safetySpans, autoSpans);
    if (conflict) {
      getMessage().error(
        `端口 ${conflict.port} 已在「${conflict.groupName}」中管理，自定义组禁止添加或操作`,
      );
      return;
    }
    setSavingRule(true);
    try {
      const url = editingRule
        ? `/panel/api/nodes/firewall/rules/update/${node.id}/${editingRule.id}`
        : `/panel/api/nodes/firewall/rules/add/${node.id}`;
      const msg = await HttpUtil.post(url, {
        action: ruleAction,
        proto: ruleProto,
        portFrom: pFrom,
        portTo: pTo,
        source: ruleSource.trim(),
        remark: ruleRemark.trim(),
        enable: editingRule ? editingRule.enable : true,
      });
      if (msg.success) {
        setRuleModalOpen(false);
        invalidateFw();
      }
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRuleEnable = async (rule: FirewallRule, next: boolean) => {
    const msg = await HttpUtil.post(
      `/panel/api/nodes/firewall/rules/update/${node.id}/${rule.id}`,
      {
        action: rule.action,
        proto: rule.proto,
        portFrom: rule.portFrom,
        portTo: rule.portTo,
        source: rule.source,
        remark: rule.remark,
        enable: next,
      },
      { silent: true },
    );
    if (msg.success) invalidateFw();
  };

  const handleDeleteRule = async (ruleId: number) => {
    const msg = await HttpUtil.post(
      `/panel/api/nodes/firewall/rules/del/${node.id}/${ruleId}`,
    );
    if (msg.success) invalidateFw();
  };

  const handleMoveRule = async (index: number, delta: -1 | 1) => {
    if (!view) return;
    const list = [...view.customRules];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const [moved] = list.splice(index, 1);
    list.splice(target, 0, moved);
    const msg = await HttpUtil.post(
      `/panel/api/nodes/firewall/rules/reorder/${node.id}`,
      { orderedIds: list.map((r) => r.id) },
      { silent: true },
    );
    if (msg.success) invalidateFw();
  };

  const handleApply = async () => {
    setApplying(true);
    try {
      const msg = await HttpUtil.post<ApplyResult>(
        `/panel/api/nodes/firewall/apply/${node.id}`,
        { rollbackSecs: Number(rollbackSecs) || 60 },
      );
      if (msg.success) {
        invalidateFw();
      }
    } finally {
      setApplying(false);
    }
  };

  const handleTakeoverUfw = async () => {
    setTakingOver(true);
    try {
      const msg = await HttpUtil.post<ApplyResult>(
        `/panel/api/nodes/firewall/takeover/${node.id}`,
        { rollbackSecs: Number(rollbackSecs) || 60 },
      );
      if (msg.success) {
        invalidateFw();
      }
    } finally {
      setTakingOver(false);
    }
  };

  const handleConfirm = async () => {
    setConfirming(true);
    try {
      const msg = await HttpUtil.post(
        `/panel/api/nodes/firewall/confirm/${node.id}`,
        { hash: view?.pendingHash || '' },
      );
      if (msg.success) {
        invalidateFw();
      }
    } finally {
      setConfirming(false);
    }
  };

  const handleRollback = async () => {
    setRollingBack(true);
    try {
      const msg = await HttpUtil.post(`/panel/api/nodes/firewall/rollback/${node.id}`);
      if (msg.success) {
        invalidateFw();
      }
    } finally {
      setRollingBack(false);
    }
  };

  const diffLines = useMemo(() => {
    if (!view) return [];
    return computeRulesetDiff(view.appliedRuleset || '', view.desiredRuleset || '');
  }, [view]);

  if (!view) {
    return (
      <GlassCard className="py-10 text-center text-sm text-[color:var(--xmb-text-muted)]">
        正在读取节点防火墙状态…
      </GlassCard>
    );
  }

  return (
    <div className="space-y-4">
      {view.pending && view.rollbackDeadline && view.rollbackDeadline > 0 ? (
        <ConfirmCountdownBanner
          deadlineMs={view.rollbackDeadline}
          confirming={confirming}
          rollingBack={rollingBack}
          onConfirm={() => {
            void handleConfirm();
          }}
          onRollback={() => {
            void handleRollback();
          }}
          onExpired={() => {
            void fwQuery.refetch();
            onUpdated();
          }}
        />
      ) : null}

      {view.ufwActive ? (
        <GlassCard className="space-y-3 border border-[color:var(--xmb-warn)]/45 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[color:var(--xmb-warn)]" />
                <h3 className="text-sm font-semibold text-[color:var(--xmb-text)]">
                  检测到此节点正在运行 UFW 防火墙（共 {view.ufwRules.length} 条入站规则）
                </h3>
              </div>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                启用 XMB 的 nftables 防火墙前必须先完成接管：系统将把现有 UFW 规则自动过滤掉保护组与自动关联组端口后导入至自定义组、备份并停用 UFW，再原子应用 inet xmb 规则集（同样受 60 秒防锁死回滚保护）。
              </p>
            </div>

            <Button disabled={takingOver || view.offline} onClick={handleTakeoverUfw}>
              <ShieldCheck className="h-4 w-4" />
              {takingOver ? '正在导入并接管…' : '导入 UFW 规则并切换至 nftables'}
            </Button>
          </div>

          {view.ufwRules.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {view.ufwRules.map((ur) => (
                <span
                  key={`${ur.number}-${ur.raw}`}
                  className="rounded-md bg-[color:var(--xmb-card-inner)] px-2 py-1 font-mono text-xs text-[color:var(--xmb-text)]"
                >
                  {ur.raw}
                </span>
              ))}
            </div>
          ) : null}
        </GlassCard>
      ) : null}

      <GlassCard className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[color:var(--xmb-inbound)]" />
            <span className="text-sm font-semibold text-[color:var(--xmb-text)]">
              托管 nftables 防火墙 (table inet xmb)
            </span>
          </div>

          <Switch
            checked={view.fwEnabled}
            disabled={savingSettings || (view.ufwActive && !view.fwEnabled)}
            aria-label="启用节点防火墙"
            onCheckedChange={(checked) => {
              void updateSettings({ fwEnabled: checked });
            }}
          />

          <Badge tone={view.offline ? 'amber' : view.nftInstalled ? 'green' : 'neutral'}>
            {view.offline
              ? '节点离线'
              : view.ufwActive
                ? '待接管 UFW'
                : view.nftInstalled
                  ? 'nftables 就绪'
                  : '未检测到 nft'}
          </Badge>

          {view.hasDiff ? (
            <Badge tone="amber">有待下发变更</Badge>
          ) : (
            <Badge tone="green">与节点生效规则一致</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-[color:var(--xmb-text-muted)]">
            <span>防锁死回滚计时</span>
            <NativeSelect
              value={rollbackSecs}
              onChange={(e) => setRollbackSecs(e.target.value)}
              className="h-8 w-28 text-xs"
            >
              <option value="60">60 秒</option>
              <option value="90">90 秒</option>
              <option value="120">120 秒</option>
            </NativeSelect>
          </label>

          <Button
            variant="secondary"
            size="sm"
            disabled={fwQuery.isFetching}
            onClick={() => {
              void fwQuery.refetch();
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${fwQuery.isFetching ? 'animate-spin' : ''}`} />
            刷新状态
          </Button>

          <Button
            size="sm"
            disabled={applying || view.offline || (view.ufwActive && view.fwEnabled)}
            onClick={() => {
              void handleApply();
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {applying
              ? '正在下发…'
              : view.fwEnabled
                ? '应用变更并启动防锁死验证'
                : '下发停用并清理 xmb 表'}
          </Button>
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <GlassCard className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-semibold text-[color:var(--xmb-text)]">
                1. 保护组 ({view.safetyRules.length})
              </h4>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                确保管理终端与面板自身不被拦截
              </p>
            </div>
            <Switch
              checked={view.fwSshEnabled}
              aria-label="启用保护组"
              onCheckedChange={(checked) => {
                void updateSettings({ fwSshEnabled: checked });
              }}
            />
          </div>

          {!view.fwSshEnabled ? (
            <InnerTile className="border border-[color:var(--xmb-danger)]/45 text-xs text-[color:var(--xmb-danger)]">
              注意：已关闭保护组！应用后管理端口将不再放行，终端断开后将在倒计时结束时自动回滚恢复。
            </InnerTile>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-end gap-2">
              <label className="block flex-1 space-y-1">
                <span className="text-xs text-[color:var(--xmb-text-muted)]">节点 SSH 端口</span>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={sshPortInput}
                  onChange={(e) => setSshPortInput(e.target.value)}
                  className="h-8 tabular-nums"
                />
              </label>
              <Button
                variant="secondary"
                size="sm"
                disabled={savingSettings}
                onClick={() => {
                  void handleSaveSshPort();
                }}
              >
                保存端口
              </Button>
            </div>
            {view.detectedSshPort &&
            view.detectedSshPort > 0 &&
            view.detectedSshPort !== view.fwSshPort ? (
              <div className="flex items-center justify-between text-[11px] text-[color:var(--xmb-warn)]">
                <span>检测到节点实际 SSH 监听端口：{view.detectedSshPort}</span>
                <button
                  type="button"
                  onClick={() => {
                    void handleSaveSshPort(view.detectedSshPort);
                  }}
                  className="font-medium underline cursor-pointer"
                >
                  一键填入并保存
                </button>
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            {view.safetyRules.map((sr) => (
              <InnerTile
                key={`${sr.proto}-${sr.portFrom}-${sr.remark}`}
                className={`space-y-0.5 p-2.5 text-xs ${view.fwSshEnabled ? '' : 'opacity-45'}`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 font-medium text-[color:var(--xmb-text)]">
                    <Lock className="h-3 w-3 text-[color:var(--xmb-online)]" />
                    {sr.remark || '保底放行'}
                  </span>
                  <Badge tone="green">ACCEPT</Badge>
                </div>
                <div className="font-mono text-[11px] text-[color:var(--xmb-text-muted)]">
                  {renderRuleSummary(sr)}
                </div>
              </InnerTile>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-semibold text-[color:var(--xmb-text)]">
                2. 自动关联组 ({view.autoRules.length})
              </h4>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                按当前节点启用的入站与转发实时生成，自动排除保护组端口
              </p>
            </div>
            <Switch
              checked={view.fwAutoEnabled}
              aria-label="启用自动关联组"
              onCheckedChange={(checked) => {
                void updateSettings({ fwAutoEnabled: checked });
              }}
            />
          </div>

          {view.autoRules.length === 0 ? (
            <InnerTile className="py-6 text-center text-xs text-[color:var(--xmb-text-muted)]">
              当前节点暂无对外监听的启用入站
            </InnerTile>
          ) : (
            <div className="max-h-[300px] space-y-2 overflow-auto">
              {view.autoRules.map((ar, idx) => (
                <InnerTile
                  key={`${idx}-${ar.proto}-${ar.portFrom}`}
                  className={`space-y-0.5 p-2.5 text-xs ${view.fwAutoEnabled ? '' : 'opacity-45'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-[color:var(--xmb-text)]">
                      {ar.remark || `端口 ${ar.portFrom}`}
                    </span>
                    <Badge tone="primary">AUTO</Badge>
                  </div>
                  <div className="font-mono text-[11px] text-[color:var(--xmb-text-muted)]">
                    {renderRuleSummary(ar)}
                  </div>
                </InnerTile>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-semibold text-[color:var(--xmb-text)]">
                3. 自定义组 ({view.customRules.length})
              </h4>
              <p className="text-xs text-[color:var(--xmb-text-muted)]">
                按需放行或丢弃特定端口与来源 CIDR（与前两组端口互斥）
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                checked={view.fwCustomEnabled}
                aria-label="启用自定义组"
                onCheckedChange={(checked) => {
                  void updateSettings({ fwCustomEnabled: checked });
                }}
              />
              <Button size="sm" onClick={openAddRule}>
                <Plus className="h-3.5 w-3.5" />
                新增
              </Button>
            </div>
          </div>

          {view.customRules.length === 0 ? (
            <InnerTile className="py-6 text-center text-xs text-[color:var(--xmb-text-muted)]">
              暂无自定义防火墙规则（默认策略已拦截所有未放行入站连接）
            </InnerTile>
          ) : (
            <div className="max-h-[300px] space-y-2 overflow-auto">
              {view.customRules.map((cr, idx) => {
                const lockedConflict = findReservedPortConflict(
                  normalizeFwProto(cr.proto),
                  cr.portFrom,
                  cr.portTo || cr.portFrom,
                  safetySpans,
                  autoSpans,
                );
                const isLocked = Boolean(lockedConflict);
                return (
                <InnerTile
                  key={cr.id}
                  className={`space-y-1.5 p-2.5 text-xs ${
                    view.fwCustomEnabled && cr.enable && !isLocked ? '' : 'opacity-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Badge tone={cr.action === 'drop' ? 'red' : 'green'}>
                        {cr.action === 'drop' ? 'DROP' : 'ACCEPT'}
                      </Badge>
                      <span className="truncate font-medium text-[color:var(--xmb-text)]">
                        {cr.remark || `规则 #${cr.id}`}
                      </span>
                    </div>
                    <Switch
                      checked={cr.enable}
                      disabled={isLocked}
                      aria-label={`启用自定义规则 ${cr.id}`}
                      onCheckedChange={(checked) => {
                        void handleToggleRuleEnable(cr, checked);
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px] text-[color:var(--xmb-text-muted)]">
                      {renderRuleSummary(cr)}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={isLocked || idx === 0}
                        aria-label={`上移防火墙规则 ${idx + 1}`}
                        onClick={() => {
                          void handleMoveRule(idx, -1);
                        }}
                      >
                        <ArrowUp className="h-3 w-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={isLocked || idx === view.customRules.length - 1}
                        aria-label={`下移防火墙规则 ${idx + 1}`}
                        onClick={() => {
                          void handleMoveRule(idx, 1);
                        }}
                      >
                        <ArrowDown className="h-3 w-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={isLocked}
                        aria-label={`编辑防火墙规则 ${cr.id}`}
                        onClick={() => openEditRule(cr)}
                      >
                        <Pencil className="h-3 w-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={isLocked}
                        aria-label={`删除防火墙规则 ${cr.id}`}
                        onClick={() => {
                          void handleDeleteRule(cr.id);
                        }}
                      >
                        <Trash2 className="h-3 w-3 text-[color:var(--xmb-danger)]" />
                      </Button>
                    </div>
                  </div>
                </InnerTile>
                );
              })}
            </div>
          )}
        </GlassCard>
      </div>

      <GlassCard className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-[color:var(--xmb-text)]">
              待应用规则集变更对比 (Diff · /etc/xmb-agent/nft.conf)
            </h4>
            <p className="text-xs text-[color:var(--xmb-text-muted)]">
              待下发哈希：{view.desiredHash.slice(0, 12)} · 当前生效哈希：
              {view.appliedHash ? view.appliedHash.slice(0, 12) : '无'}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowFullDesired((prev) => !prev)}
          >
            {showFullDesired ? '查看变更 Diff' : '查看完整 nft.conf'}
          </Button>
        </div>

        <pre className="max-h-[320px] overflow-auto rounded-[10px] bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-200">
          {showFullDesired
            ? view.desiredRuleset
            : diffLines.map((d, idx) => (
                <div
                  key={`${idx}-${d.kind}-${d.text}`}
                  className={
                    d.kind === 'add'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : d.kind === 'remove'
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'text-slate-300'
                  }
                >
                  {d.kind === 'add' ? `+ ${d.text}` : d.kind === 'remove' ? `- ${d.text}` : `  ${d.text}`}
                </div>
              ))}
        </pre>
      </GlassCard>

      <Modal
        open={ruleModalOpen}
        onOpenChange={setRuleModalOpen}
        title={editingRule ? '编辑自定义防火墙规则' : '新增自定义防火墙规则'}
        description="自定义规则写入节点 inet xmb input 链，端口留 0 时需指定来源 IP/CIDR。"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRuleModalOpen(false)}>
              取消
            </Button>
            <Button disabled={savingRule || Boolean(modalPortConflict)} onClick={handleSaveRule}>
              {savingRule ? '保存中…' : '保存规则'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">动作</span>
              <NativeSelect
                value={ruleAction}
                onChange={(e) => setRuleAction(e.target.value as 'accept' | 'drop')}
              >
                <option value="accept">ACCEPT（允许进入）</option>
                <option value="drop">DROP（静默丢弃）</option>
              </NativeSelect>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">协议</span>
              <NativeSelect
                value={ruleProto}
                onChange={(e) => setRuleProto(e.target.value as 'tcp' | 'udp' | 'both')}
              >
                <option value="tcp">TCP</option>
                <option value="udp">UDP</option>
                <option value="both">TCP + UDP</option>
              </NativeSelect>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                起始端口（0 表示不限端口）
              </span>
              <Input
                type="number"
                min={0}
                max={65535}
                value={rulePortFrom}
                onChange={(e) => {
                  setRulePortFrom(e.target.value);
                  if (!editingRule) setRulePortTo(e.target.value);
                }}
                className="tabular-nums"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                结束端口
              </span>
              <Input
                type="number"
                min={0}
                max={65535}
                value={rulePortTo}
                onChange={(e) => setRulePortTo(e.target.value)}
                className="tabular-nums"
              />
            </label>
          </div>

          {modalPortConflict ? (
            <InnerTile className="border border-[color:var(--xmb-danger)]/45 text-xs text-[color:var(--xmb-danger)]">
              端口 {modalPortConflict.port} 已在「{modalPortConflict.groupName}」中管理，自定义组禁止再次添加或操作。
            </InnerTile>
          ) : null}

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              来源 IP 或 CIDR（留空匹配任意来源，支持 IPv4 / IPv6）
            </span>
            <Input
              value={ruleSource}
              onChange={(e) => setRuleSource(e.target.value)}
              placeholder="例如 203.0.113.0/24 或 2001:db8::/32"
              className="font-mono text-xs"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              规则备注
            </span>
            <Input
              value={ruleRemark}
              onChange={(e) => setRuleRemark(e.target.value)}
              placeholder="例如 允许反代节点回源"
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
