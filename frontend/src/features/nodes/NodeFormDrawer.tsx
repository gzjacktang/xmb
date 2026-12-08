import { useEffect, useRef, useState } from 'react';
import { SideDrawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  AgentNodeProvisionResultSchema,
  type AgentNodeProvisionResult,
  type Node,
} from '@/generated/zod';
import { HttpUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { parseMsg } from '@/utils/zodValidate';

const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } } as const;
const ONE_GB = 1024 * 1024 * 1024;

export interface NodeFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'add' | 'edit';
  node: Node | null;
  onSaved: (provision?: AgentNodeProvisionResult | null) => void;
}

export function NodeFormDrawer({
  open,
  onOpenChange,
  mode,
  node,
  onSaved,
}: NodeFormDrawerProps) {
  const isEdit = mode === 'edit' && node != null;
  const isLocal = Boolean(node?.mode === 'local');

  const [name, setName] = useState('');
  const [publicHost, setPublicHost] = useState('');
  const [role, setRole] = useState('landing');
  const [countryCode, setCountryCode] = useState('');
  const [provider, setProvider] = useState('');
  const [quotaGB, setQuotaGB] = useState('0');
  const [quotaMode, setQuotaMode] = useState('both');
  const [quotaResetDay, setQuotaResetDay] = useState('1');
  const [quotaAction, setQuotaAction] = useState('alert');
  const [sortOrder, setSortOrder] = useState('0');
  const [remark, setRemark] = useState('');
  const [enable, setEnable] = useState(true);
  const [saving, setSaving] = useState(false);
  const initializedSessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null;
      return;
    }
    const sessionKey = isEdit && node ? `edit:${node.id}` : 'add';
    if (initializedSessionRef.current === sessionKey) {
      return;
    }
    initializedSessionRef.current = sessionKey;

    if (isEdit && node) {
      setName(node.name || '');
      setPublicHost(node.publicHost || node.address || '');
      setRole(node.role || 'landing');
      setCountryCode(node.countryCode || '');
      setProvider(node.provider || '');
      setQuotaGB(
        node.quotaBytes > 0
          ? String(Math.round((node.quotaBytes / ONE_GB) * 100) / 100)
          : '0',
      );
      setQuotaMode(
        node.quotaMode === 'up' ? 'out' : node.quotaMode || 'both',
      );
      setQuotaResetDay(String(node.quotaResetDay || 1));
      setQuotaAction(node.quotaAction || 'alert');
      setSortOrder(String(node.sortOrder || 0));
      setRemark(node.remark || '');
      setEnable(node.enable);
    } else {
      setName('');
      setPublicHost('');
      setRole('landing');
      setCountryCode('');
      setProvider('');
      setQuotaGB('0');
      setQuotaMode('both');
      setQuotaResetDay('1');
      setQuotaAction('alert');
      setSortOrder('0');
      setRemark('');
      setEnable(true);
    }
  }, [open, isEdit, node]);

  const handleSubmit = async () => {
    if (!name.trim()) {
      getMessage().error('请输入节点名称');
      return;
    }
    const gb = Math.max(0, Number(quotaGB) || 0);
    const payload = {
      name: name.trim(),
      publicHost: publicHost.trim(),
      address: publicHost.trim(),
      role,
      countryCode: countryCode.trim().toUpperCase(),
      provider: provider.trim(),
      quotaBytes: Math.round(gb * ONE_GB),
      quotaMode,
      quotaResetDay: Math.min(28, Math.max(1, Math.trunc(Number(quotaResetDay) || 1))),
      quotaAction,
      sortOrder: Math.trunc(Number(sortOrder) || 0),
      remark: remark.trim(),
      enable: isLocal ? true : enable,
    };

    setSaving(true);
    try {
      if (isEdit && node) {
        const msg = await HttpUtil.post(`/panel/api/nodes/update/${node.id}`, payload, JSON_HEADERS);
        if (msg?.success) {
          onOpenChange(false);
          onSaved(null);
        }
      } else {
        const msg = await HttpUtil.post('/panel/api/nodes/add', payload, JSON_HEADERS);
        if (msg?.success) {
          const parsed = parseMsg(msg, AgentNodeProvisionResultSchema, 'nodes/add');
          onOpenChange(false);
          onSaved(parsed.obj);
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `编辑节点 · ${node?.name ?? ''}` : '新增被控节点'}
      description={
        isLocal
          ? '主控本机节点由面板进程直接管理，不可停用或删除，可配置对外订阅地址与配额。'
          : '填写节点元数据，保存后将生成一键安装 xmb-agent 的终端命令。'
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={saving} onClick={handleSubmit}>
            {saving ? '正在保存…' : isEdit ? '保存更改' : '创建并获取安装命令'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">节点名称 *</span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如 JP-Tokyo-01"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">节点角色</span>
            <NativeSelect value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="landing">落地节点（承载代理入站）</option>
              <option value="relay">中转节点（承载入口转发）</option>
              <option value="both">混合（同时可做中转与落地）</option>
            </NativeSelect>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
            对外连接地址（IP 或域名，用于生成订阅链接）
          </span>
          <Input
            value={publicHost}
            onChange={(e) => setPublicHost(e.target.value)}
            placeholder="留空则在 Agent 首次握手时自动填入远端出口 IP"
          />
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              国家/地区代码
            </span>
            <Input
              value={countryCode}
              maxLength={2}
              onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
              placeholder="JP / SG / HK / US"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
              厂商 / ASN
            </span>
            <Input
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="例如 AWS / DMIT"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">排序权重</span>
            <Input
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            />
          </label>
        </div>

        <div className="xmb-inner space-y-3 p-3.5">
          <div className="text-xs font-semibold text-[color:var(--xmb-text)]">月度流量配额</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">
                月流量额度（GB，0 为不限）
              </span>
              <Input
                type="number"
                min={0}
                step="0.1"
                value={quotaGB}
                onChange={(e) => setQuotaGB(e.target.value)}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">计费统计口径</span>
              <NativeSelect value={quotaMode} onChange={(e) => setQuotaMode(e.target.value)}>
                <option value="both">双向累加（上行 + 下行）</option>
                <option value="out">仅计出站（上行方向）</option>
                <option value="max">单向取较大值（max）</option>
                <option value="down">仅计下行</option>
              </NativeSelect>
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">每月重置日（1–28）</span>
              <Input
                type="number"
                min={1}
                max={28}
                value={quotaResetDay}
                onChange={(e) => setQuotaResetDay(e.target.value)}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[color:var(--xmb-text-muted)]">超额执行动作</span>
              <NativeSelect value={quotaAction} onChange={(e) => setQuotaAction(e.target.value)}>
                <option value="alert">仅在面板内告警（推荐）</option>
                <option value="disable">超额自动停用节点</option>
              </NativeSelect>
            </label>
          </div>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">备注</span>
          <Textarea
            rows={2}
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            placeholder="机房线路说明、到期日备忘等"
          />
        </label>

        {!isLocal ? (
          <div className="xmb-inner flex items-center justify-between px-3.5 py-2.5">
            <div>
              <div className="text-sm font-medium text-[color:var(--xmb-text)]">启用节点</div>
              <div className="text-xs text-[color:var(--xmb-text-muted)]">
                停用后主控将主动断开该节点的 Agent 连接
              </div>
            </div>
            <Switch checked={enable} onCheckedChange={setEnable} aria-label="启用节点" />
          </div>
        ) : null}
      </div>
    </SideDrawer>
  );
}
