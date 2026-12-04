import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { useAuthStore, useMessageStore } from '../store';
import { notifyDesktop } from '../utils/notification';
import { buildMessageDesktopNotification, type MessageNotificationGroup } from '../utils/message-notification';
import { SocketCoordinator, createRuntimeTokenProvider, readSocketCoordinatorEnabled, SocketTabCoordinator } from '../auth/socket';
import { SocketClientLifecycleDiagnostics } from '../observability/socket-client-lifecycle';
import { emitClientLog, normalizeSocketDisconnectReason, safeClientErrorClass } from '../observability/client-logger';
import { getSocketBaseUrl, isNative } from '@/platform/runtime';

let globalSocket: Socket | null = null;
let globalUserId: number | null = null;
let globalToken: string | null = null;
let globalCoordinator: SocketCoordinator | null = null;
let globalTabs: SocketTabCoordinator | null = null;
let globalLifecycleDiagnostics: SocketClientLifecycleDiagnostics | null = null;
let desktopMessageGroups = new Map<string, MessageNotificationGroup>();
const WEB_SOCKET_START_DELAY_MS = 800;

export function createUnreadCountRefresher(
  readUnreadCount: () => Promise<{ unreadCount: number }>,
  commitUnreadCount: (count: number) => void,
  isCurrentSession: () => boolean,
) {
  let latestRequestId = 0;

  return async () => {
    const requestId = ++latestRequestId;
    try {
      const result = await readUnreadCount();
      if (requestId !== latestRequestId || !isCurrentSession()) return;
      commitUnreadCount(result.unreadCount);
    } catch {
      // Realtime unread refresh is best-effort; the next event/reconnect retries it.
    }
  };
}

export function useSocket() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [, setSocketRevision] = useState(0);
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const authMode = useAuthStore((state) => state.authMode);
  const isLoggedIn = useAuthStore((state) => state.isLoggedIn);
  const setUnreadCount = useMessageStore((state) => state.setUnreadCount);
  const addMessage = useMessageStore((state) => state.addMessage);

  useEffect(() => {
    if (!isLoggedIn || !user || !token) {
      setSocket(null);
      setUnreadCount(0);
      return;
    }

    if (globalSocket && globalUserId === user.id && globalToken === token) {
      setSocket(globalSocket);
      return;
    }

    const userIdentityChanged = globalUserId !== null && globalUserId !== user.id;
    if (globalSocket) {
      globalCoordinator?.destroy();
      globalCoordinator = null;
      globalLifecycleDiagnostics?.destroyed('identity_changed');
      globalLifecycleDiagnostics = null;
      globalSocket.disconnect();
      globalSocket = null;
    }
    desktopMessageGroups = new Map();

    if (userIdentityChanged) setUnreadCount(0);
    let cancelled = false;
    let cleanupNetworkListeners: (() => void) | null = null;
    const loadTimer = window.setTimeout(() => {
      void import('socket.io-client').then(({ io }) => {
        if (cancelled) return;
        if (globalSocket && globalUserId === user.id && globalToken === token) {
          setSocket(globalSocket);
          return;
        }

        const coordinatorEnabled = readSocketCoordinatorEnabled(import.meta.env);
        const runtime = window.__xmtAuthRuntime;
        const nextSocket = io(getSocketBaseUrl(), {
          path: '/socket.io',
          // Native networks can block a websocket upgrade. Keep polling as a secure fallback.
          transports: ['polling', 'websocket'],
          upgrade: true,
          withCredentials: true,
          reconnection: true,
          reconnectionAttempts: 5,
          reconnectionDelay: 1000,
          auth: {
            token,
            // Android credentials always come from Mobile Auth v1. Explicitly state
            // the protocol so the server never attempts legacy JWT verification.
            mode: isNative() ? 'v1-mobile' : authMode === 'v1-web' ? 'v1-web' : 'legacy',
          },
          autoConnect: !coordinatorEnabled || !runtime,
        });

        globalSocket = nextSocket;
        globalUserId = user.id;
        globalToken = token;
        const lifecycleDiagnostics = new SocketClientLifecycleDiagnostics(import.meta.env.DEV);
        globalLifecycleDiagnostics = lifecycleDiagnostics;
        lifecycleDiagnostics.created();
        setSocket(nextSocket);
        let reconnectAttempt = 0;
        const refreshUnreadCount = createUnreadCountRefresher(
          () => import('../api/messages').then(({ getUnreadCount }) => getUnreadCount()),
          setUnreadCount,
          () => {
            const currentAuth = useAuthStore.getState();
            return globalSocket === nextSocket
              && globalUserId === user.id
              && globalToken === token
              && currentAuth.isLoggedIn
              && currentAuth.user?.id === user.id
              && currentAuth.token === token;
          },
        );

        if (coordinatorEnabled && runtime) {
          const coordinator = new SocketCoordinator({
            socket: nextSocket,
            tokenProvider: createRuntimeTokenProvider(runtime),
          });
          globalCoordinator = coordinator;
          globalTabs = new SocketTabCoordinator();
          globalTabs.on((event) => {
            if (event === 'logout') coordinator.logout();
            if (event === 'token_refreshed' && !nextSocket.connected) coordinator.connect();
          });
          coordinator.connect();
        }

        nextSocket.on('connect', () => {
          lifecycleDiagnostics.connected();
          if (reconnectAttempt > 0) {
            nextSocket.emit('socket:lifecycle:reconnect', { attempt: reconnectAttempt });
            reconnectAttempt = 0;
          }
          emitClientLog({ event: 'socket.connected', level: 'info' });
          setSocketRevision((revision) => revision + 1);
          setSocket(nextSocket);
          void refreshUnreadCount();
          window.dispatchEvent(new Event('xmt-messages-refresh'));
        });

        nextSocket.on('connect_error', (error) => {
          emitClientLog({ event: 'socket.connect_failed', level: 'warn', fields: { errorClass: safeClientErrorClass(error) } });
          setSocketRevision((revision) => revision + 1);
        });

        nextSocket.on('disconnect', (reason) => {
          lifecycleDiagnostics.disconnected(reason);
          emitClientLog({ event: 'socket.disconnected', level: 'info', fields: { reason: normalizeSocketDisconnectReason(reason) } });
          setSocketRevision((revision) => revision + 1);
        });

        const onNetworkStatus = (event: Event) => {
          const online = (event as CustomEvent<{ connected?: boolean }>).detail?.connected;
          if (online && !nextSocket.connected) nextSocket.connect();
          if (online === false && isNative()) nextSocket.disconnect();
        };
        const onResume = () => {
          if (!nextSocket.connected) nextSocket.connect();
        };
        window.addEventListener('xmt-network-status', onNetworkStatus);
        window.addEventListener('xmt-app-resume', onResume);
        cleanupNetworkListeners = () => {
          window.removeEventListener('xmt-network-status', onNetworkStatus);
          window.removeEventListener('xmt-app-resume', onResume);
        };

        nextSocket.io.on('reconnect_attempt', (attempt) => {
          reconnectAttempt = Number.isInteger(attempt) ? attempt : 0;
          lifecycleDiagnostics.reconnectAttempt(attempt);
        });

        nextSocket.on('new_message', (message) => {
          addMessage(message);
          notifyDesktop(buildMessageDesktopNotification(message, desktopMessageGroups));
          window.dispatchEvent(new Event('xmt-messages-refresh'));
        });

        nextSocket.on('unread_count', () => {
          void refreshUnreadCount();
        });
      }).catch((error) => {
        if (cancelled) return;
        emitClientLog({ event: 'socket.transport_load_failed', level: 'warn', fields: { errorClass: safeClientErrorClass(error) } });
      });
    }, isNative() ? 0 : WEB_SOCKET_START_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(loadTimer);
      cleanupNetworkListeners?.();
    };
  }, [addMessage, authMode, isLoggedIn, setUnreadCount, token, user]);

  useEffect(() => {
    if (!isLoggedIn && globalSocket) {
      globalLifecycleDiagnostics?.destroyed('logout');
      globalLifecycleDiagnostics = null;
      globalSocket.disconnect();
      globalSocket = null;
      desktopMessageGroups = new Map();
      globalCoordinator?.destroy();
      globalCoordinator = null;
      globalTabs?.notify('logout');
      globalTabs?.close();
      globalTabs = null;
      globalUserId = null;
      globalToken = null;
      setSocket(null);
    }
  }, [isLoggedIn]);

  return socket;
}
