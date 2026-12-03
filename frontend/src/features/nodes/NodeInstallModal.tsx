import { useState } from 'react';
import { Copy, KeyRound, ShieldAlert } from 'lucide-react';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  AgentNodeProvisionResultSchema,
  type AgentNodeProvisionResult,
} from '@/generated/zod';
import { ClipboardManager, HttpUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { parseMsg } from '@/utils/zodValidate';

export interface NodeInstallModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodeId: number | null;
  info: AgentNodeProvisionResult | null;
  onUpdatedInfo: (next: AgentNodeProvisionResult) => void;
}

export function NodeInstallModal({
  open,
  onOpenChange,
  nodeId,
  info,
  onUpdatedInfo,
}: NodeInstallModalProps) {
  const [rotating, setRotating] = useState(false);

  const hasPlainToken = Boolean(info?.nodeToken);

  const copyCommand = async () => {
    if (!info?.installCommand) return;
    const ok = await ClipboardManager.copyText(info.installCommand);
    if (ok) getMessage().success('已复制一键安装命令');
  };

  const rotateToken = async () => {
    if (!nodeId) return;
    setRotating(true);
    try {
      const msg = await HttpUtil.post(`/panel/api/nodes/rotateToken/${nodeId}`);
      if (msg?.success) {
        const parsed = parseMsg(msg, AgentNodeProvisionResultSchema, 'nodes/rotateToken');
        if (parsed.obj) onUpdatedInfo(parsed.obj);
      }
    } finally {
      setRotating(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`Agent 部署命令${info?.node?.name ? ` · ${info.node.name}` : ''}`}
      description="仅支持 Debian / Ubuntu (Linux amd64)。在目标服务器上以 root 执行以下命令即可自动注册并连回主控。"
      className="max-w-2xl"
      footer={
        <>
          <Button variant="outline" disabled={rotating || !nodeId} onClick={rotateToken}>
            <KeyRound className="h-3.5 w-3.5" />
            {rotating ? '正在轮换…' : '重新生成令牌'}
          </Button>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button disabled={!hasPlainToken} onClick={copyCommand}>
            <Copy className="h-3.5 w-3.5" />
            复制安装命令
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!hasPlainToken ? (
          <div className="flex items-start gap-2 rounded-xl bg-[color:var(--xmb-warn)]/12 p-3 text-xs text-[color:var(--xmb-warn)]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              出于安全设计，主控数据库只保存令牌哈希。如需获取完整可执行安装命令，请点击下方「重新生成令牌」（旧连接将立即失效）。
            </span>
          </div>
        ) : null}

        <div className="space-y-1">
          <div className="text-xs font-medium text-[color:var(--xmb-text-muted)]">一键安装命令</div>
          <pre className="xmb-inner overflow-x-auto whitespace-pre-wrap break-all p-3 font-mono text-xs text-[color:var(--xmb-text)]">
            {info?.installCommand || '—'}
          </pre>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
          <div className="xmb-inner p-2.5">
            <div className="text-[color:var(--xmb-text-muted)]">主控 WSS 地址</div>
            <div className="mt-0.5 break-all font-mono text-[color:var(--xmb-text)]">
              {info?.masterWsUrl || '—'}
            </div>
          </div>
          <div className="xmb-inner p-2.5">
            <div className="text-[color:var(--xmb-text-muted)]">TLS 证书 SHA-256 指纹</div>
            <div className="mt-0.5 break-all font-mono text-[color:var(--xmb-text)]">
              {info?.certSha256 || '未配置证书（使用 WS 或公信 CA）'}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
