import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from './utils';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'flex h-9 w-full rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-3 py-1.5 text-sm text-[color:var(--xmb-text)] placeholder:text-[color:var(--xmb-text-muted)]/70 transition-colors focus:border-[color:var(--xmb-inbound)] focus:outline-none focus:ring-2 focus:ring-[color:var(--xmb-inbound)]/25 disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);

Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'flex min-h-[80px] w-full rounded-[10px] border border-[color:var(--xmb-border-subtle)] bg-[color:var(--xmb-card-inner)] px-3 py-2 text-sm text-[color:var(--xmb-text)] placeholder:text-[color:var(--xmb-text-muted)]/70 transition-colors focus:border-[color:var(--xmb-inbound)] focus:outline-none focus:ring-2 focus:ring-[color:var(--xmb-inbound)]/25 disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);

Textarea.displayName = 'Textarea';
