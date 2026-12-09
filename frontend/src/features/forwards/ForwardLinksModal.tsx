import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { Copy, QrCode } from 'lucide-react';
import { z } from 'zod';
import { keys } from '@/api/queryKeys';
import {
  ForwardShareLinkSchema,
  type Forward,
  type ForwardShareLink,
} from '@/generated/zod';
import { ClipboardManager, HttpUtil } from '@/utils';
import { getMessage } from '@/utils/messageBus';
import { parseMsg } from '@/utils/zodValidate';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { InnerTile } from '@/components/xmb/GlassCard';

const ShareLinkListSchema = z.array(ForwardShareLinkSchema);

export function ForwardLinksModal({
  open,
  onOpenChange,
  forward,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  forward: Forward | null;
}) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [qrTargetEmail, setQrTargetEmail] = useState<string>('');

  const linksQuery = useQuery({
    queryKey: keys.forwards.links(forward?.id ?? 0),
    enabled: open && Boolean(forward && forward.id > 0),
    queryFn: async (): Promise<ForwardShareLink[]> => {
      if (!forward) return [];
      const msg = await HttpUtil.get(`/panel/api/forwards/links/${forward.id}`, undefined, {
        silent: true,
      });
      if (!msg?.success) return [];
      const parsed = parseMsg(msg, ShareLinkListSchema, 'forwards/links');
      return Array.isArray(parsed.obj) ? parsed.obj : [];
    },
  });

  const links = linksQuery.data ?? [];

  const copyText = async (val: string, tip: string) => {
    if (!val) return;
    const ok = await ClipboardManager.copyText(val);
    if (ok) getMessage().success(tip);
  };

  const showQr = async (item: ForwardShareLink) => {
    try {
      const svg = await QRCode.toString(item.link, { type: 'svg', margin: 1, width: 180 });
      setQrSvg(svg);
      setQrTargetEmail(item.clientEmail);
    } catch {
      setQrSvg('');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setQrSvg('');
          setQrTargetEmail('');
        }
        onOpenChange(next);
      }}
      title={`中转节点链接 · :${forward?.listenPort ?? ''}`}
      description={
        forward
          ? `${forward.chainDisplay || `${forward.relayNodeName || '中转'} → ${forward.landingNodeName || forward.targetHost}`}（协议与密钥自动沿用末端落地入站）`
          : undefined
      }
      className="max-w-2xl"
      footer={
        <>
          {links.length > 0 ? (
            <Button
              variant="secondary"
              onClick={() =>
                void copyText(
                  links.map((item) => item.link).join('\n'),
                  '已复制全部经过此中转的节点链接',
                )
              }
            >
              <Copy className="h-3.5 w-3.5" />
              复制全部 ({links.length})
            </Button>
          ) : null}
          <Button onClick={() => onOpenChange(false)}>完成</Button>
        </>
      }
    >
      <div className="space-y-3">
        {qrSvg ? (
          <InnerTile className="flex flex-col items-center gap-2 p-3">
            <div
              className="flex h-[176px] w-[176px] items-center justify-center rounded-xl bg-white p-2"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <span className="text-xs text-[color:var(--xmb-text-muted)]">
              扫码导入 · {qrTargetEmail}
            </span>
          </InnerTile>
        ) : null}

        {linksQuery.isLoading ? (
          <div className="py-8 text-center text-xs text-[color:var(--xmb-text-muted)]">
            正在生成经过中转的分享链接…
          </div>
        ) : links.length === 0 ? (
          <InnerTile className="p-4 text-center text-xs text-[color:var(--xmb-text-muted)]">
            {forward?.upstreamBrokenReason
              ? `当前转发链路异常（${forward.upstreamBrokenReason}），请先恢复下游规则或入站。`
              : forward?.targetInboundId || forward?.terminalInboundId
                ? '目标落地入站尚未挂载启用中的客户端，请先在「用户」页将用户挂载到该落地入站。'
                : '该转发链末端指向外部自定义地址（未关联面板入站），不支持自动拼装代理协议链接。'}
          </InnerTile>
        ) : (
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {links.map((item) => (
              <InnerTile
                key={`${item.clientId}-${item.clientEmail}`}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge tone="primary">{item.clientEmail}</Badge>
                    <span className="truncate font-medium text-[color:var(--xmb-text)]">
                      {item.remark}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-[color:var(--xmb-text-muted)]">
                    {item.link}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    title="显示二维码"
                    aria-label={`显示 ${item.clientEmail} 二维码`}
                    onClick={() => void showQr(item)}
                  >
                    <QrCode className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void copyText(item.link, `已复制 ${item.clientEmail} 中转链接`)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制
                  </Button>
                </div>
              </InnerTile>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
