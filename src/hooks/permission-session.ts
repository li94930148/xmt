import { useAuthStore } from '../store';
import { unwrapApiResponse } from '../api/response';
import { emitClientLog, safeClientErrorClass } from '../observability/client-logger';

export type PermissionLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface PermissionSnapshot {
  actorId: number | null;
  status: PermissionLoadStatus;
  permissions: string[];
  updatedAt: number | null;
}

const EMPTY_SNAPSHOT: PermissionSnapshot = {
  actorId: null,
  status: 'idle',
  permissions: [],
  updatedAt: null,
};

const PERMISSION_REFRESH_INTERVAL_MS = 45_000;
const PERMISSION_CHANNEL_NAME = 'xmt-permission-refresh-v1';
const listeners = new Set<() => void>();

let snapshot = EMPTY_SNAPSHOT;
let activeScope: { actorId: number; token: string; key: string } | null = null;
let activeRequest: { key: string; controller: AbortController; promise: Promise<void> } | null = null;
let requestGeneration = 0;
let signalUsers = 0;
let signalCleanup: (() => void) | null = null;
let permissionChannel: BroadcastChannel | null = null;

function notifyListeners() {
  for (const listener of listeners) listener();
}

function publish(next: PermissionSnapshot) {
  snapshot = next;
  notifyListeners();
}

export function subscribePermissionSnapshot(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getScopeKey(actorId: number, token: string) {
  return `${actorId}\u0000${token}`;
}

export function getPermissionSnapshotForSession(actorId: number | undefined, token: string | null) {
  if (!actorId || !token || activeScope?.actorId !== actorId || activeScope.token !== token) return EMPTY_SNAPSHOT;
  return snapshot;
}

function resetSession() {
  activeRequest?.controller.abort();
  activeRequest = null;
  activeScope = null;
  requestGeneration += 1;
  publish(EMPTY_SNAPSHOT);
}

export async function refreshCurrentPermissions(force = false): Promise<void> {
  const auth = useAuthStore.getState();
  const actorId = auth.user?.id;
  const token = auth.token;
  if (!actorId || !token) {
    resetSession();
    return;
  }

  const key = getScopeKey(actorId, token);
  if (activeScope?.key !== key) {
    activeRequest?.controller.abort();
    activeRequest = null;
    activeScope = { actorId, token, key };
    requestGeneration += 1;
    publish({ actorId, status: 'loading', permissions: [], updatedAt: null });
  }

  if (!force && snapshot.status === 'ready') return;
  if (activeRequest?.key === key) return activeRequest.promise;

  const controller = new AbortController();
  const generation = ++requestGeneration;
  const scope = activeScope;
  publish({ actorId, status: 'loading', permissions: snapshot.permissions, updatedAt: snapshot.updatedAt });

  const promise = (async () => {
    try {
      const response = await fetch('/api/permissions/my', {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(`permissions_http_${response.status}`);
      const data = unwrapApiResponse<unknown>(await response.json(), '当前账号权限读取失败');
      if (!Array.isArray(data) || data.some((code) => typeof code !== 'string')) {
        throw new Error('permissions_response_invalid');
      }

      const currentAuth = useAuthStore.getState();
      if (controller.signal.aborted || activeScope !== scope || requestGeneration !== generation
        || currentAuth.user?.id !== actorId || currentAuth.token !== token) return;
      publish({ actorId, status: 'ready', permissions: data, updatedAt: Date.now() });
    } catch (error) {
      const currentAuth = useAuthStore.getState();
      if (controller.signal.aborted || activeScope !== scope || requestGeneration !== generation
        || currentAuth.user?.id !== actorId || currentAuth.token !== token) return;
      emitClientLog({ event: 'permissions.load_failed', level: 'error', fields: { errorClass: safeClientErrorClass(error) } });
      publish({ actorId, status: 'error', permissions: [], updatedAt: null });
    }
  })();
  activeRequest = { key, controller, promise };
  try {
    await promise;
  } finally {
    if (activeRequest?.promise === promise) activeRequest = null;
  }
}

export function notifyPermissionDataChanged() {
  try { permissionChannel?.postMessage({ type: 'refresh' }); } catch { /* The foreground refresh below remains available. */ }
  void refreshCurrentPermissions(true);
}

function installPermissionRefreshSignals() {
  if (signalCleanup || typeof window === 'undefined' || typeof document === 'undefined') return;
  const refreshIfVisible = () => {
    if (document.visibilityState !== 'hidden') void refreshCurrentPermissions(true);
  };
  const interval = window.setInterval(refreshIfVisible, PERMISSION_REFRESH_INTERVAL_MS);
  window.addEventListener('focus', refreshIfVisible);
  window.addEventListener('online', refreshIfVisible);
  document.addEventListener('visibilitychange', refreshIfVisible);

  const unsubscribeAuth = useAuthStore.subscribe((state, previous) => {
    if (state.user?.id === previous.user?.id && state.token === previous.token) return;
    if (!state.user?.id || !state.token) resetSession();
    else void refreshCurrentPermissions(true);
  });

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(PERMISSION_CHANNEL_NAME);
      channel.addEventListener('message', refreshIfVisible);
      permissionChannel = channel;
    } catch {
      channel = null;
    }
  }

  signalCleanup = () => {
    window.clearInterval(interval);
    window.removeEventListener('focus', refreshIfVisible);
    window.removeEventListener('online', refreshIfVisible);
    document.removeEventListener('visibilitychange', refreshIfVisible);
    unsubscribeAuth();
    channel?.close();
    if (permissionChannel === channel) permissionChannel = null;
  };
}

export function retainPermissionSession() {
  signalUsers += 1;
  installPermissionRefreshSignals();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    signalUsers = Math.max(0, signalUsers - 1);
    if (signalUsers === 0) {
      signalCleanup?.();
      signalCleanup = null;
    }
  };
}
