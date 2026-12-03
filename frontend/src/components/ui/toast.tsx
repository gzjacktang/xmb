import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { dismissToast, subscribeToasts, type ToastItem } from '@/utils/messageBus';

export function ToastViewport() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => subscribeToasts(setItems), []);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-16 z-[100] flex max-w-sm flex-col gap-2"
    >
      {items.map((item) => {
        const icon =
          item.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[color:var(--xmb-online)]" />
          ) : item.kind === 'error' ? (
            <XCircle className="h-4 w-4 shrink-0 text-[color:var(--xmb-danger)]" />
          ) : item.kind === 'warning' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[color:var(--xmb-warn)]" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[color:var(--xmb-inbound)]" />
          );

        return (
          <div
            key={item.id}
            className="xmb-glass-solid pointer-events-auto flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm text-[color:var(--xmb-text)]"
          >
            {icon}
            <span className="flex-1 break-words">{item.text}</span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => dismissToast(item.id)}
              className="rounded p-0.5 text-[color:var(--xmb-text-muted)] hover:text-[color:var(--xmb-text)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
