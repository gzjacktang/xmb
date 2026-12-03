import type { HTMLAttributes } from 'react';
import { cn } from '@/components/ui/utils';

export function GlassCard({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('xmb-glass p-4 transition-colors', className)} {...props} />;
}

export function InnerTile({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('xmb-inner p-2.5', className)} {...props} />;
}
