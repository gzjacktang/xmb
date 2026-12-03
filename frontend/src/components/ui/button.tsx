import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--xmb-inbound)]/50 disabled:pointer-events-none disabled:opacity-50 cursor-pointer select-none',
  {
    variants: {
      variant: {
        primary:
          'bg-[color:var(--xmb-inbound)] text-white shadow-sm hover:brightness-105 active:brightness-95',
        secondary:
          'bg-[color:var(--xmb-card-inner)] text-[color:var(--xmb-text)] border border-[color:var(--xmb-border-subtle)] hover:bg-[color:var(--xmb-card-hover)]',
        outline:
          'border border-[color:var(--xmb-border-subtle)] bg-transparent text-[color:var(--xmb-text)] hover:bg-[color:var(--xmb-card-inner)]',
        ghost:
          'bg-transparent text-[color:var(--xmb-text-muted)] hover:bg-[color:var(--xmb-card-inner)] hover:text-[color:var(--xmb-text)]',
        danger:
          'bg-[color:var(--xmb-danger)] text-white shadow-sm hover:brightness-105 active:brightness-95',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-9 px-3.5 text-sm',
        lg: 'h-10 px-5 text-sm',
        icon: 'h-8 w-8 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);

Button.displayName = 'Button';
