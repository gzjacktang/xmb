import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy } from 'lucide-react';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ClipboardManager } from '@/utils';
import { getMessage } from '@/utils/messageBus';

export interface QrCodeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  value: string;
  subtitle?: string;
}

export function QrCodeModal({ open, onOpenChange, title, value, subtitle }: QrCodeModalProps) {
  const [svg, setSvg] = useState('');

  useEffect(() => {
    let cancelled = false;
    if (!open || !value) {
      setSvg('');
      return () => {
        cancelled = true;
      };
    }
    QRCode.toString(value, { type: 'svg', margin: 1, width: 220 })
      .then((out) => {
        if (!cancelled) setSvg(out);
      })
      .catch(() => {
        if (!cancelled) setSvg('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, value]);

  const handleCopy = async () => {
    const ok = await ClipboardManager.copyText(value);
    if (ok) getMessage().success('已复制到剪贴板');
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={subtitle}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button onClick={handleCopy}>
            <Copy className="h-3.5 w-3.5" />
            复制链接
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-3">
        <div
          className="flex h-[236px] w-[236px] items-center justify-center rounded-2xl bg-white p-2 shadow-inner"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
        <code className="xmb-inner w-full break-all px-3 py-2 text-xs text-[color:var(--xmb-text-muted)]">
          {value}
        </code>
      </div>
    </Modal>
  );
}
