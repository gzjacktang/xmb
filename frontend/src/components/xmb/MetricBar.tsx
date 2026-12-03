import { cn } from '@/components/ui/utils';

export interface MetricBarProps {
  used: number;
  total: number;
  className?: string;
}

export function MetricBar({ used, total, className }: MetricBarProps) {
  const unlimited = !total || total <= 0;
  const pct = unlimited ? 100 : Math.min(100, Math.max(0, (used / total) * 100));

  let barColor = 'var(--xmb-online)';
  if (unlimited) {
    barColor = 'var(--xmb-traffic)';
  } else if (pct >= 90) {
    barColor = 'var(--xmb-danger)';
  } else if (pct >= 70) {
    barColor = 'var(--xmb-warn)';
  }

  return (
    <div
      className={cn(
        'h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--xmb-text-muted)]/15',
        className,
      )}
    >
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{
          width: `${unlimited ? 32 : Math.max(pct, used > 0 ? 3 : 0)}%`,
          backgroundColor: barColor,
          opacity: unlimited ? 0.55 : 1,
        }}
      />
    </div>
  );
}
