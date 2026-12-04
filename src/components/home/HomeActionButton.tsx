import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type HomeActionButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

type HomeActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode;
  variant?: HomeActionButtonVariant;
};

const variantClassNames: Record<HomeActionButtonVariant, string> = {
  primary: 'xmt-btn-primary border-transparent text-white',
  secondary: 'xmt-btn-secondary',
  ghost: 'xmt-btn-ghost',
  danger: 'xmt-btn-danger',
};

/** Uses the shared token-based button surface without loading optional React Bits effects on Home. */
export default function HomeActionButton({
  children,
  className = '',
  variant = 'secondary',
  type = 'button',
  ...props
}: HomeActionButtonProps) {
  return (
    <button
      {...props}
      type={type}
      data-reactbits-button={variant}
      className={`xmt-btn min-w-0 shrink appearance-none align-middle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-primary disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 ${variantClassNames[variant]} ${className}`}
    >
      {children}
    </button>
  );
}
