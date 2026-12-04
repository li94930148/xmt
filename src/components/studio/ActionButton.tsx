import { lazy, Suspense, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useEffectiveReactBitsAppearanceConfig } from '@/features/reactbits-appearance/ReactBitsAppearancePreviewContext';
import type { ReactBitsButtonVariant } from '@/features/reactbits-appearance/ReactBitsButtonSlot';

const ReactBitsButtonSlot = lazy(() => import('@/features/reactbits-appearance/ReactBitsButtonSlot').then(({ ReactBitsButtonSlot: component }) => ({ default: component })));

const commonClasses = [
  'xmt-btn min-w-0 shrink',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-primary',
  'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
].join(' ');

const variantClasses: Record<ReactBitsButtonVariant, string> = {
  primary: 'xmt-btn-primary border-transparent text-white',
  ai: 'border-studio-violet/30 bg-studio-violet/10 text-studio-violet-contrast hover:bg-studio-violet/20',
  secondary: 'xmt-btn-secondary',
  ghost: 'xmt-btn-ghost',
  danger: 'xmt-btn-danger',
  icon: 'xmt-btn-secondary px-3',
};

type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode;
  variant?: ReactBitsButtonVariant;
};

export default function ActionButton({ children, className = '', variant = 'secondary', ...props }: ActionButtonProps) {
  const config = useEffectiveReactBitsAppearanceConfig();
  const enhanced = variant !== 'danger' && config.motionMode !== 'off'
    && (config.buttonInteraction.component !== 'none'
      || ((variant === 'primary' || variant === 'ai') && config.buttonSurface.component !== 'standard'));
  const buttonClassName = `${commonClasses} ${variantClasses[variant]} ${className}`.trim();
  const fallback = (
    <button {...props} type={props.type || 'button'} className={buttonClassName} data-reactbits-button={variant}>
      {children}
    </button>
  );

  if (!enhanced) return fallback;

  return (
    <Suspense fallback={fallback}>
      <ReactBitsButtonSlot className={className} variant={variant} {...props}>{children}</ReactBitsButtonSlot>
    </Suspense>
  );
}
