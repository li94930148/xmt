import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';

type XMTCardProps = ComponentPropsWithoutRef<'div'> & { children: ReactNode; glow?: boolean };

export default function XMTCard({ children, className, glow = false, ...props }: XMTCardProps) {
  return (
    <div
      className={twMerge(
        'xmt-card studio-sheen relative overflow-hidden rounded-card border border-studio-border-soft bg-studio-surface-glass shadow-card backdrop-blur-xl transition-[transform,border-color,box-shadow] duration-200 hover:border-studio-border-active hover:shadow-glow-primary',
        glow ? 'hover:shadow-glow-cyan' : '',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
