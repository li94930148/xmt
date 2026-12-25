import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store';
import type { FeedbackKind } from './studio/FeedbackNotice';
import FeedbackToast from './studio/FeedbackToast';

type Notification = { id: number; title: string; message: string; type: FeedbackKind };

function NotificationItem({ notification }: { notification: Notification }) {
  const remove = useAppStore((state) => state.removeNotification);
  const dismiss = useCallback(() => remove(notification.id), [remove, notification.id]);
  return <FeedbackToast type={notification.type} title={notification.title} message={notification.message} onDismiss={dismiss} />;
}

export default function AppNotifications({ mobile = false }: { mobile?: boolean }) {
  const notifications = useAppStore((state) => state.notifications);
  const seen = useRef(new Set<number>());
  const [polite, setPolite] = useState<Notification | null>(null);
  const [urgent, setUrgent] = useState<Notification | null>(null);
  useEffect(() => {
    for (const item of notifications) {
      if (!seen.current.has(item.id)) {
        if (item.type === 'error') setUrgent(item);
        else setPolite(item);
      }
    }
    seen.current = new Set(notifications.map((item) => item.id));
  }, [notifications]);
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {polite ? <span key={polite.id}>{polite.title}。{polite.message}</span> : null}
      </div>
      <div className="sr-only" role="alert" aria-live="assertive" aria-atomic="true">
        {urgent ? <span key={urgent.id}>{urgent.title}。{urgent.message}</span> : null}
      </div>
      {notifications.length > 0 ? <section aria-label="操作提醒" className={`pointer-events-none fixed z-notification space-y-2 ${mobile
        ? 'inset-x-4 bottom-28' : 'bottom-4 right-4 w-[min(24rem,calc(100vw-2rem))]'} max-h-[min(70vh,32rem)] overflow-y-auto overscroll-contain`}>
        {notifications.map((notification) => <NotificationItem key={notification.id} notification={notification} />)}
      </section> : null}
    </>
  );
}
