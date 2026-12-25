import type { ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

export type FeedbackKind = 'success' | 'error' | 'warning' | 'info';

const styles = {
  success: { surface: 'border-studio-success/30 bg-studio-success-soft', accent: 'text-studio-success-contrast', icon: CheckCircle2 },
  error: { surface: 'border-studio-coral/35 bg-studio-coral-soft', accent: 'text-studio-coral-contrast', icon: AlertCircle },
  warning: { surface: 'border-studio-amber/35 bg-studio-amber-soft', accent: 'text-studio-amber-contrast', icon: AlertTriangle },
  info: { surface: 'border-studio-primary/30 bg-studio-primary-soft', accent: 'text-studio-primary-contrast', icon: Info },
} satisfies Record<FeedbackKind, { surface: string; accent: string; icon: typeof Info }>;

export default function FeedbackNotice({ type, title, message, onDismiss, icon, className, announce = true }: {
  type: FeedbackKind;
  title?: string;
  message: string;
  onDismiss?: () => void;
  icon?: ReactNode;
  className?: string;
  announce?: boolean;
}) {
  const style = styles[type];
  const Icon = style.icon;
  return (
    <div
      role={announce ? (type === 'error' ? 'alert' : 'status') : undefined}
      aria-atomic={announce ? true : undefined}
      className={twMerge(`flex items-start gap-3 rounded-card border px-4 py-3 ${style.surface}`, className)}
    >
      <span aria-hidden="true" className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-button bg-studio-surface/60 ${style.accent}`}>
        {icon ?? <Icon className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1 break-words">
        {title ? <p className={`text-sm font-semibold leading-5 ${style.accent}`}>{title}</p> : null}
        <p className={`${title ? 'mt-1 ' : ''}text-sm leading-5 text-studio-text-primary`}>{message}</p>
      </div>
      {onDismiss ? (
        <button type="button" onClick={onDismiss} aria-label={title ? `关闭通知：${title}` : '关闭通知'}
          className="xmt-btn xmt-btn-ghost -mr-2 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center !p-0 text-studio-text-secondary hover:text-studio-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-studio-primary">
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}
