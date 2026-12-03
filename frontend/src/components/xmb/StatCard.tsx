import type { ReactNode } from 'react';
import { GlassCard } from './GlassCard';
import { cn } from '@/components/ui/utils';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  unit?: string;
  subtitle?: ReactNode;
  icon?: ReactNode;
  accentVar?: string;
  className?: string;
}

export function StatCard({
  label,
  value,
  unit,
  subtitle,
  icon,
  accentVar = 'var(--xmb-inbound)',
  className,
}: StatCardProps) {
  return (
    <GlassCard className={cn('flex flex-col justify-between gap-2 p-4', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">{label}</span>
        {icon ? (
          <span
            className="flex h-7 w-7 items-center justify-center rounded-lg"
            style={{
              backgroundColor: `color-mix(in srgb, ${accentVar} 14%, transparent)`,
              color: accentVar,
            }}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <div className="flex items-baseline gap-1.5 tabular-nums">
        <span className="text-2xl font-bold tracking-tight text-[color:var(--xmb-text)]">
          {value}
        </span>
        {unit ? (
          <span className="text-xs font-medium text-[color:var(--xmb-text-muted)]">{unit}</span>
        ) : null}
      </div>
      {subtitle ? (
        <div className="text-[11px] text-[color:var(--xmb-text-muted)] tabular-nums">{subtitle}</div>
      ) : null}
    </GlassCard>
  );
}
