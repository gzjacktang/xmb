import { cn } from '@/components/ui/utils';

export interface SparkBarSample {
  rttMs: number;
  ok: boolean;
}

export function SparkBars({
  samples,
  count = 20,
  className,
}: {
  samples: SparkBarSample[];
  count?: number;
  className?: string;
}) {
  const padded: Array<SparkBarSample | null> = Array.from({ length: count }, (_, idx) => {
    const offset = samples.length - count + idx;
    return offset >= 0 ? samples[offset] ?? null : null;
  });

  return (
    <div className={cn('inline-flex items-end gap-[2px] h-3.5', className)} aria-label="线路探测状态">
      {padded.map((s, idx) => {
        if (!s) {
          return (
            <span
              key={idx}
              className="w-[3px] h-2 rounded-[1px] bg-[color:var(--xmb-text-muted)]/20"
            />
          );
        }
        const color = !s.ok
          ? 'var(--xmb-danger)'
          : s.rttMs > 120
            ? 'var(--xmb-danger)'
            : s.rttMs > 50
              ? 'var(--xmb-warn)'
              : 'var(--xmb-online)';
        const heightPct = !s.ok ? 100 : Math.min(100, Math.max(35, Math.round((s.rttMs / 160) * 100)));
        return (
          <span
            key={idx}
            title={s.ok ? `${s.rttMs} ms` : '丢包'}
            className="w-[3px] rounded-[1px]"
            style={{ height: `${heightPct}%`, backgroundColor: color }}
          />
        );
      })}
    </div>
  );
}
