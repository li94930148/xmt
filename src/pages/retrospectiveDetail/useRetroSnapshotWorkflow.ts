import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import {
  generateRetroSnapshot,
  getRetrospectiveDetailForRecovery,
  type RetrospectiveDetail,
} from '../../api/retrospectives';
import { useAuthStore } from '../../store';
import { toFriendlyRetroError } from '../../components/retrospectives/retroLabels';
import {
  clearRetroSnapshotMarker,
  persistRetroSnapshotMarker,
  readPendingRetroSnapshot,
  type PendingRetroSnapshotRecovery,
} from '../retrospectiveDetailRecoveryStorage';

type SnapshotRecoveryState = 'posting' | 'needs_check' | 'checking' | 'unknown' | 'storage_error' | null;
type SnapshotRecovery = { marker: PendingRetroSnapshotRecovery | null; state: SnapshotRecoveryState; message?: string };
type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' };

type Props = {
  actorId: number;
  retroId: number;
  detail: RetrospectiveDetail | null;
  currentRetroIdRef: MutableRefObject<number>;
  applyDetail: (next: RetrospectiveDetail) => void;
  beginMutation: () => boolean;
  endMutation: () => void;
  addNotification: (notification: Notification) => void;
};

function readSnapshotRecovery(actorId: number, retroId: number): SnapshotRecovery {
  try {
    const result = readPendingRetroSnapshot(window.sessionStorage, actorId, retroId);
    return result.marker
      ? { marker: result.marker, state: 'needs_check' }
      : result.error
        ? { marker: null, state: 'storage_error', message: result.error }
        : { marker: null, state: null };
  } catch {
    return { marker: null, state: 'storage_error', message: '本机快照核验记录暂不可用。为避免重复生成，快照操作已锁定。' };
  }
}

function persistSnapshotMarker(marker: PendingRetroSnapshotRecovery) {
  try {
    return persistRetroSnapshotMarker(window.sessionStorage, marker);
  } catch {
    return false;
  }
}

function clearSnapshotMarker(marker: PendingRetroSnapshotRecovery) {
  try {
    return clearRetroSnapshotMarker(window.sessionStorage, marker);
  } catch {
    return false;
  }
}

export function useRetroSnapshotWorkflow({
  actorId,
  retroId,
  detail,
  currentRetroIdRef,
  applyDetail,
  beginMutation,
  endMutation,
  addNotification,
}: Props) {
  const scopeKey = `${actorId}:${retroId}`;
  const scopeRef = useRef({ key: scopeKey, generation: 0 });
  if (scopeRef.current.key !== scopeKey) {
    scopeRef.current = { key: scopeKey, generation: scopeRef.current.generation + 1 };
  }
  const [recoveryState, setRecoveryState] = useState(() => ({ scopeKey, recovery: readSnapshotRecovery(actorId, retroId) }));
  const currentRecovery = recoveryState.scopeKey === scopeKey ? recoveryState.recovery : null;
  const visibleRecovery = currentRecovery?.state ? currentRecovery : null;
  const activeCheckRef = useRef<{ token: string; generation: number } | null>(null);

  const setRecoveryForScope = useCallback((generation: number, recovery: SnapshotRecovery) => {
    if (scopeRef.current.key !== scopeKey || scopeRef.current.generation !== generation) return;
    setRecoveryState({ scopeKey, recovery });
  }, [scopeKey]);

  const isCurrentSnapshotScope = useCallback((marker: PendingRetroSnapshotRecovery, generation: number) => (
    scopeRef.current.key === `${marker.actorId}:${marker.retroId}`
    && scopeRef.current.generation === generation
    && currentRetroIdRef.current === marker.retroId
    && Number(useAuthStore.getState().user?.id || 0) === marker.actorId
  ), [currentRetroIdRef]);

  useEffect(() => {
    setRecoveryState({ scopeKey, recovery: readSnapshotRecovery(actorId, retroId) });
  }, [actorId, retroId, scopeKey]);

  const verifySnapshotRecovery = useCallback(async (marker: PendingRetroSnapshotRecovery) => {
    const generation = scopeRef.current.generation;
    const token = `${marker.actorId}:${marker.retroId}:${marker.requestId}`;
    if (!isCurrentSnapshotScope(marker, generation)
      || (activeCheckRef.current?.token === token && activeCheckRef.current.generation === generation)) return;
    const check = { token, generation };
    activeCheckRef.current = check;
    setRecoveryForScope(generation, { marker, state: 'checking' });
    try {
      const refreshed = await getRetrospectiveDetailForRecovery(marker.retroId);
      if (!isCurrentSnapshotScope(marker, generation)) return;
      if (refreshed.retrospective?.id !== marker.retroId || !Array.isArray(refreshed.snapshots)
        || refreshed.snapshots.some((snapshot) => !Number.isSafeInteger(snapshot.id) || snapshot.id <= 0)) {
        setRecoveryForScope(generation, { marker, state: 'unknown', message: '服务器返回的快照状态无法核对；本次不会自动重新生成。' });
        return;
      }
      applyDetail(refreshed);
      const currentIds = refreshed.snapshots.map((snapshot) => snapshot.id).sort((left, right) => left - right);
      const beforeIds = [...marker.beforeSnapshotIds].sort((left, right) => left - right);
      const changed = JSON.stringify(currentIds) !== JSON.stringify(beforeIds);
      if (!clearSnapshotMarker(marker)) {
        setRecoveryForScope(generation, { marker, state: 'unknown', message: '服务器快照已读取，但本机核验记录尚未确认清除。为避免重复替换，操作继续锁定。' });
        return;
      }
      setRecoveryForScope(generation, { marker: null, state: null });
      addNotification(changed
        ? { title: '指标快照已核实', message: '服务器快照已变化；本次不会自动重复生成。', type: 'success' }
        : { title: '快照结果已核实未更新', message: '服务器快照与操作前一致；未自动重发，可确认后再生成。', type: 'warning' });
    } catch (error) {
      if (!isCurrentSnapshotScope(marker, generation)) return;
      setRecoveryForScope(generation, { marker, state: 'unknown', message: `快照生成结果尚未确认：${toFriendlyRetroError(error)}。核实成功前不会再次生成。` });
    } finally {
      if (activeCheckRef.current === check) activeCheckRef.current = null;
    }
  }, [addNotification, applyDetail, isCurrentSnapshotScope, setRecoveryForScope]);

  useEffect(() => {
    const entry = visibleRecovery;
    if (entry?.marker && entry.state === 'needs_check') void verifySnapshotRecovery(entry.marker);
  }, [verifySnapshotRecovery, visibleRecovery]);

  const generateSnapshot = useCallback(async () => {
    const generation = scopeRef.current.generation;
    const snapshot = detail;
    if (!snapshot || snapshot.retrospective.id !== retroId || visibleRecovery || !beginMutation()) return false;
    let requestId = '';
    try {
      requestId = window.crypto.randomUUID();
    } catch {
      endMutation();
      addNotification({ title: '无法安全生成快照', message: '当前浏览器无法生成核验编号，指标快照未提交。', type: 'error' });
      return false;
    }
    const marker: PendingRetroSnapshotRecovery = {
      actorId,
      retroId,
      requestId,
      beforeSnapshotIds: snapshot.snapshots.map((item) => item.id).sort((left, right) => left - right),
    };
    if (!Number.isSafeInteger(actorId) || actorId <= 0
      || marker.beforeSnapshotIds.length > 200
      || marker.beforeSnapshotIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
      || new Set(marker.beforeSnapshotIds).size !== marker.beforeSnapshotIds.length
      || !persistSnapshotMarker(marker)) {
      setRecoveryForScope(generation, {
        marker: null,
        state: 'storage_error',
        message: '本机快照核验记录未能写入并回读确认。本次未发送生成请求，请检查浏览器存储后重试。',
      });
      endMutation();
      return false;
    }
    setRecoveryForScope(generation, { marker, state: 'posting' });
    try {
      const updated = await generateRetroSnapshot(marker.retroId, { mode: 'replace' });
      if (!isCurrentSnapshotScope(marker, generation)) return false;
      applyDetail(updated);
      if (clearSnapshotMarker(marker)) {
        setRecoveryForScope(generation, { marker: null, state: null });
        addNotification({ title: '指标快照已更新', message: '已读取 XMT 系统内部数据', type: 'success' });
      } else {
        setRecoveryForScope(generation, { marker, state: 'needs_check' });
        await verifySnapshotRecovery(marker);
      }
      return true;
    } catch (error) {
      if (!isCurrentSnapshotScope(marker, generation)) return false;
      setRecoveryForScope(generation, { marker, state: 'unknown', message: `快照生成结果尚未确认：${toFriendlyRetroError(error)}。核实成功前不会再次生成。` });
      addNotification({ title: '生成快照结果待核实', message: `${toFriendlyRetroError(error)} 已锁定重复生成；正在只读核实服务器状态。`, type: 'warning' });
      await verifySnapshotRecovery(marker);
      return false;
    } finally {
      endMutation();
    }
  }, [actorId, addNotification, applyDetail, beginMutation, detail, endMutation, isCurrentSnapshotScope, retroId, setRecoveryForScope, verifySnapshotRecovery, visibleRecovery]);

  return {
    snapshotRecovery: visibleRecovery,
    verifySnapshotRecovery,
    generateSnapshot,
  };
}
