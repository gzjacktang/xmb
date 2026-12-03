import { forwardRef, type SelectHTMLAttributes } from 'react';
import { cn } from './utils';

export const NativeSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'flex h-9 w-full rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-3 py-1.5 text-sm text-[color:var(--xmb-text)] transition-colors focus:border-[color:var(--xmb-inbound)] focus:outline-none focus:ring-2 focus:ring-[color:var(--xmb-inbound)]/25 disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);

NativeSelect.displayName = 'NativeSelect';
