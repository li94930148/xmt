export type HomeTone = 'primary' | 'cyan' | 'violet' | 'coral' | 'amber' | 'success' | 'muted';

export const homeStageToneClasses: Record<Exclude<HomeTone, 'muted'>, string> = {
  amber: 'bg-studio-amber/12 text-studio-amber-contrast',
  cyan: 'bg-studio-cyan/12 text-studio-cyan-contrast',
  violet: 'bg-studio-violet/12 text-studio-violet-contrast',
  coral: 'bg-studio-coral/12 text-studio-coral-contrast',
  success: 'bg-studio-success/12 text-studio-success-contrast',
  primary: 'bg-studio-primary/12 text-studio-primary-contrast',
};
