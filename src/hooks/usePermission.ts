import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuthStore } from '../store';
import {
  getPermissionSnapshotForSession,
  refreshCurrentPermissions,
  retainPermissionSession,
  subscribePermissionSnapshot,
} from './permission-session';

export function usePermission() {
  const userId = useAuthStore((state) => state.user?.id);
  const token = useAuthStore((state) => state.token);
  const readSnapshot = useCallback(() => getPermissionSnapshotForSession(userId, token), [userId, token]);
  const snapshot = useSyncExternalStore(subscribePermissionSnapshot, readSnapshot, readSnapshot);
  const loading = Boolean(userId && snapshot.status !== 'ready' && snapshot.status !== 'error');
  const error = Boolean(userId && snapshot.status === 'error');
  const permissions = snapshot.status === 'ready' ? snapshot.permissions : [];

  useEffect(() => {
    const release = retainPermissionSession();
    if (userId && token) void refreshCurrentPermissions();
    return release;
  }, [userId, token]);

  const hasPermission = (code: string): boolean => {
    if (!userId || loading) return false;
    return !error && (permissions.includes(code) || permissions.includes('*'));
  };

  const hasAnyPermission = (codes: string[]): boolean => {
    if (!userId || loading) return false;
    return !error && (permissions.includes('*') || codes.some((code) => permissions.includes(code)));
  };

  const hasAllPermissions = (codes: string[]): boolean => {
    if (!userId || loading) return false;
    return !error && (permissions.includes('*') || codes.every((code) => permissions.includes(code)));
  };

  const refreshPermissions = useCallback(() => refreshCurrentPermissions(true), []);

  return {
    permissions,
    loading,
    error,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    refreshPermissions,
  };
}
