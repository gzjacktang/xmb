import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, RotateCcw, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface ConfirmCountdownBannerProps {
  deadlineMs: number;
  confirming?: boolean;
  rollingBack?: boolean;
  onConfirm: () => void;
  onRollback: () => void;
  onExpired?: () => void;
}

export function ConfirmCountdownBanner({
  deadlineMs,
  confirming = false,
  rollingBack = false,
  onConfirm,
  onRollback,
  onExpired,
}: ConfirmCountdownBannerProps) {
  const [remainingSecs, setRemainingSecs] = useState(() =>
    Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000)),
  );
  const expiredFiredRef = useRef(false);
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  useEffect(() => {
    expiredFiredRef.current = false;
    const tick = () => {
      const secs = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
      setRemainingSecs(secs);
      if (secs <= 0 && !expiredFiredRef.current) {
        expiredFiredRef.current = true;
        onExpiredRef.current?.();
      }
    };
    tick();
    const timer = window.setInterval(tick, 300);
    return () => window.clearInterval(timer);
  }, [deadlineMs]);

  return (
    <div
      role="alert"
      className="rounded-[14px] border border-[color:var(--xmb-warn)]/45 bg-[color:var(--xmb-warn)]/12 p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[color:var(--xmb-warn)]" />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[color:var(--xmb-text)]">
                防火墙新规则验证中 · 剩余{' '}
                <span className="font-mono text-base font-bold tabular-nums text-[color:var(--xmb-warn)]">
                  {remainingSecs}s
                </span>{' '}
                自动回滚
              </span>
            </div>
            <p className="text-xs text-[color:var(--xmb-text-muted)]">
              请验证当前 SSH 与业务连接正常后点击「确认保留」。若不慎锁死连接或节点断连，无需任何操作，倒计时归零后节点本机将自动恢复上一版规则集。
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={rollingBack || confirming}
            onClick={onRollback}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {rollingBack ? '回滚中…' : '立即回滚'}
          </Button>
          <Button
            size="sm"
            disabled={confirming || rollingBack}
            onClick={onConfirm}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {confirming ? '确认中…' : '确认保留当前规则'}
          </Button>
        </div>
      </div>
    </div>
  );
}
