import { useEffect, useState, type ReactNode } from 'react';
import FeedbackNotice, { type FeedbackKind } from './FeedbackNotice';

const duration: Record<FeedbackKind, number | null> = { success: 4500, info: 6000, warning: 10000, error: null };

export default function FeedbackToast({ type, title, message, icon, onDismiss }: {
  type: FeedbackKind;
  title: string;
  message: string;
  icon?: ReactNode;
  onDismiss: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const timeout = duration[type];
    if (timeout === null || hovered || focused) return;
    const timer = window.setTimeout(onDismiss, timeout);
    return () => window.clearTimeout(timer);
  }, [type, hovered, focused, onDismiss]);

  return (
    <div className="pointer-events-auto animate-slide-in rounded-card shadow-floating motion-reduce:animate-none" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}>
      <FeedbackNotice type={type} title={title} message={message} icon={icon} onDismiss={onDismiss} announce={false}
        className="bg-studio-surface-elevated" />
    </div>
  );
}
