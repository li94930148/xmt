import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { FileText } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import HomeActionButton from './HomeActionButton';
import type { HomeTone } from './homeTokens';

const homeStatusToneClasses: Record<HomeTone, string> = {
  primary: 'border-studio-primary/35 bg-studio-primary-soft text-studio-primary-contrast',
  cyan: 'border-studio-cyan/35 bg-studio-cyan-soft text-studio-cyan-contrast',
  violet: 'border-studio-violet/35 bg-studio-violet-soft text-studio-violet-contrast',
  coral: 'border-studio-coral/35 bg-studio-coral-soft text-studio-coral-contrast',
  amber: 'border-studio-amber/35 bg-studio-amber-soft text-studio-amber-contrast',
  success: 'border-studio-success/35 bg-studio-success-soft text-studio-success-contrast',
  muted: 'border-studio-border-soft bg-[var(--xmt-overlay-tint)] text-studio-text-secondary',
};

export function HomeStatusPill({ children, tone = 'muted', className = '' }: { children: ReactNode; tone?: HomeTone; className?: string }) {
  return <span className={`inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-none tracking-wide ${homeStatusToneClasses[tone]} ${className}`}>
    <span className="h-1.5 w-1.5 rounded-full bg-current shadow-[0_0_8px_currentColor]" />
    {children}
  </span>;
}

export function HomeGlassPanel({ children, className = '', ...props }: ComponentPropsWithoutRef<'div'> & { children: ReactNode }) {
  const customClasses = className.split(/\s+/).filter(Boolean);
  const overflow = customClasses.find((item) => /^overflow-(auto|hidden|visible|scroll|clip)$/.test(item)) || 'overflow-hidden';
  const borderColor = customClasses.some((item) => item.startsWith('border-studio-')) ? '' : 'border-studio-border-soft';
  const background = customClasses.some((item) => item.startsWith('bg-')) ? '' : 'bg-studio-surface-glass';
  const radius = customClasses.some((item) => item.startsWith('rounded-')) ? '' : 'rounded-panel';
  return <div {...props} className={`studio-sheen min-w-0 ${overflow} ${radius} border ${borderColor} ${background} shadow-card backdrop-blur-xl ${className}`.trim()}>{children}</div>;
}

export function HomeEmptyState({
  icon: Icon = FileText,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-studio-border-soft bg-[var(--xmt-overlay-tint)] px-6 py-14 text-center">
      <div className="xmt-empty-illustration mb-5 flex h-16 w-16 items-center justify-center rounded-card border border-studio-border-soft bg-studio-surface-soft text-studio-cyan ring-1 ring-inset ring-studio-border-soft">
        <Icon className="h-7 w-7" />
      </div>
      <h3 className="text-base font-semibold tracking-tight text-studio-text-primary">{title}</h3>
      {description ? <p className="mt-2 max-w-md text-sm leading-relaxed text-studio-text-secondary">{description}</p> : null}
      {actionLabel && onAction ? <HomeActionButton type="button" onClick={onAction} variant="primary" className="mt-5">{actionLabel}</HomeActionButton> : null}
    </div>
  );
}
