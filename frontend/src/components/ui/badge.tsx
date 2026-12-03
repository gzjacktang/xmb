import type { HTMLAttributes } from 'react';
import { cn } from './utils';

export type BadgeTone = 'neutral' | 'primary' | 'purple' | 'amber' | 'green' | 'red';

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: 'bg-[color:var(--xmb-card-inner)] text-[color:var(--xmb-text-muted)] border-[color:var(--xmb-border-subtle)]',
  primary: 'bg-[color:var(--xmb-inbound)]/14 text-[color:var(--xmb-inbound)] border-[color:var(--xmb-inbound)]/25',
  purple: 'bg-[color:var(--xmb-traffic)]/14 text-[color:var(--xmb-traffic)] border-[color:var(--xmb-traffic)]/25',
  amber: 'bg-[color:var(--xmb-warn)]/15 text-[color:var(--xmb-warn)] border-[color:var(--xmb-warn)]/25',
  green: 'bg-[color:var(--xmb-online)]/15 text-[color:var(--xmb-online)] border-[color:var(--xmb-online)]/25',
  red: 'bg-[color:var(--xmb-danger)]/15 text-[color:var(--xmb-danger)] border-[color:var(--xmb-danger)]/25',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4',
        TONE_CLASS[tone],
        className,
      )}
      {...props}
    />
  );
}
