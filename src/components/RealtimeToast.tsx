import { useCallback, useEffect, useState } from 'react';
import FeedbackToast from './studio/FeedbackToast';
import { useAuthStore } from '../store';

interface ToastItem {
  id: string;
  title: string;
  message: string;
  icon?: React.ReactNode;
}

let toastListener: ((item: ToastItem) => void) | null = null;

/** 全局触发 Toast（任何地方调用即可） */
export function showRealtimeToast(item: Omit<ToastItem, 'id'>) {
  const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  toastListener?.({ ...item, id });
}

export default function RealtimeToast() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [announcement, setAnnouncement] = useState<ToastItem | null>(null);
  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  useEffect(() => {
    toastListener = (item) => {
      setToasts((prev) => [...prev, item]);
      setAnnouncement(item);
    };
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.user?.id !== previous.user?.id) {
        setToasts([]);
        setAnnouncement(null);
      }
    });
    return () => { toastListener = null; unsubscribe(); };
  }, []);

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement ? <span key={announcement.id}>{announcement.title}。{announcement.message}</span> : null}
      </div>
      {toasts.length > 0 ? (
        <div className="pointer-events-none fixed right-4 top-4 z-notification max-h-[min(70vh,32rem)] w-[min(24rem,calc(100vw-2rem))] space-y-2 overflow-y-auto">
          {toasts.map((toast) => (
            <RealtimeToastItem key={toast.id} toast={toast} dismiss={dismiss} />
          ))}
        </div>
      ) : null}
    </>
  );
}

function RealtimeToastItem({ toast, dismiss }: { toast: ToastItem; dismiss: (id: string) => void }) {
  const onDismiss = useCallback(() => dismiss(toast.id), [dismiss, toast.id]);
  return <FeedbackToast type="info" title={toast.title} message={toast.message} icon={toast.icon} onDismiss={onDismiss} />;
}
