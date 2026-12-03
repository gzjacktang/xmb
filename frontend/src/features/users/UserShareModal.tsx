import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy } from 'lucide-react';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { buildClientSubUrl, loadClientShareLinks } from '@/lib/clients/share-links';
import { LinkTags, linkMetaText, parseLinkParts } from '@/lib/xray/link-label';
import type { ClientRecord, InboundOption } from '@/schemas/client';
import { ClipboardManager } from '@/utils';
import { getMessage } from '@/utils/messageBus';

export interface UserShareModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: ClientRecord | null;
  inboundsById: Record<number, InboundOption>;
  subPath: string;
  webDomain: string;
}

export function UserShareModal({
  open,
  onOpenChange,
  client,
  inboundsById,
  subPath,
  webDomain,
}: UserShareModalProps) {
  const [svg, setSvg] = useState('');
  const [links, setLinks] = useState<string[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(false);

  const subUrl = client ? buildClientSubUrl(client.subId, { subPath, webDomain }) : '';

  useEffect(() => {
    let cancelled = false;
    if (!open || !client) {
      setSvg('');
      setLinks([]);
      return () => {
        cancelled = true;
      };
    }

    if (subUrl) {
      QRCode.toString(subUrl, { type: 'svg', margin: 1, width: 200 })
        .then((out) => {
          if (!cancelled) setSvg(out);
        })
        .catch(() => {
          if (!cancelled) setSvg('');
        });
    }

    setLoadingLinks(true);
    loadClientShareLinks(client, inboundsById)
      .then((res) => {
        if (!cancelled) setLinks(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingLinks(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, client, subUrl, inboundsById]);

  const copyText = async (val: string, tip: string) => {
    if (!val) return;
    const ok = await ClipboardManager.copyText(val);
    if (ok) getMessage().success(tip);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`订阅与节点链接 · ${client?.email ?? ''}`}
      description="推荐使用聚合订阅地址导入客户端，节点增减与中转端口变更将自动同步。"
      className="max-w-2xl"
      footer={
        <>
          {links.length > 0 ? (
            <Button
              variant="secondary"
              onClick={() => copyText(links.join('\n'), '已复制全部单节点链接')}
            >
              <Copy className="h-3.5 w-3.5" />
              复制全部节点链接
            </Button>
          ) : null}
          <Button onClick={() => copyText(subUrl, '已复制订阅链接')} disabled={!subUrl}>
            <Copy className="h-3.5 w-3.5" />
            复制订阅地址
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {subUrl ? (
          <div className="flex flex-col items-center gap-4 sm:flex-row">
            <div
              className="flex h-[184px] w-[184px] shrink-0 items-center justify-center rounded-2xl bg-white p-2 shadow-inner"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
            <div className="flex-1 space-y-2 w-full">
              <div className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
                聚合订阅 URL
              </div>
              <code className="xmb-inner block break-all p-3 text-xs text-[color:var(--xmb-text)]">
                {subUrl}
              </code>
            </div>
          </div>
        ) : (
          <div className="xmb-inner p-3 text-xs text-[color:var(--xmb-text-muted)]">
            该用户未配置订阅标识（SubID），可在编辑用户时生成后开启聚合订阅。
          </div>
        )}

        <div className="space-y-2">
          <div className="text-xs font-medium text-[color:var(--xmb-text-muted)]">
            直连节点分享链接 ({links.length})
          </div>
          {loadingLinks ? (
            <div className="py-4 text-center text-xs text-[color:var(--xmb-text-muted)]">
              正在生成分享链接…
            </div>
          ) : links.length === 0 ? (
            <div className="xmb-inner py-4 text-center text-xs text-[color:var(--xmb-text-muted)]">
              当前没有已挂载的入站链接
            </div>
          ) : (
            <div className="max-h-52 space-y-1.5 overflow-y-auto">
              {links.map((lk, idx) => {
                const parts = parseLinkParts(lk);
                return (
                  <div
                    key={idx}
                    className="xmb-inner flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {parts ? <LinkTags parts={parts} /> : null}
                      <span className="truncate font-mono text-[color:var(--xmb-text)]">
                        {parts ? linkMetaText(parts) || `节点链接 #${idx + 1}` : lk}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copyText(lk, '已复制节点链接')}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
