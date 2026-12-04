import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { deleteInspiration } from '../../api';
import { getInspirationDeleteStatus, InspirationDeleteError } from '../../api/inspirations';
import type { useInspirationRecoveryReadbacks } from './useInspirationRecoveryReadbacks';
import { useAuthStore } from '../../store';
import { getUserFacingErrorMessage } from '../../lib/userFacingError';

type Notification = { title: string; message: string; type: 'success' | 'warning' | 'error' | 'info' };
type Props = {
  actorId: number | undefined;
  mountedRef: MutableRefObject<boolean>;
  deleteInFlightRef: MutableRefObject<Set<number>>;
  deleteUncertainRef: MutableRefObject<Set<number>>;
  deleteVerificationInFlightRef: MutableRefObject<Set<number>>;
  deleteRealtimeConfirmedRef: MutableRefObject<Set<number>>;
  setDeletingIds: Dispatch<SetStateAction<Set<number>>>;
  setDeleteVerificationIds: Dispatch<SetStateAction<Set<number>>>;
  setDeleteVerifyingIds: Dispatch<SetStateAction<Set<number>>>;
  addNotification: (notification: Notification) => void;
  recoveryReadbacks: ReturnType<typeof useInspirationRecoveryReadbacks>;
  finishConfirmedDelete: (id: number) => void;
};

export function useInspirationDeleteWorkflow({
  actorId,
  mountedRef,
  deleteInFlightRef,
  deleteUncertainRef,
  deleteVerificationInFlightRef,
  deleteRealtimeConfirmedRef,
  setDeletingIds,
  setDeleteVerificationIds,
  setDeleteVerifyingIds,
  addNotification,
  recoveryReadbacks,
  finishConfirmedDelete,
}: Props) {
  const handleDelete = async (id: number) => {
    if (actorId === undefined || deleteInFlightRef.current.has(id) || deleteUncertainRef.current.has(id)) return;
    const isCurrentActor = () => mountedRef.current && useAuthStore.getState().user?.id === actorId;

    deleteInFlightRef.current.add(id);
    setDeletingIds((current) => new Set(current).add(id));
    try {
      await deleteInspiration(id);
      if (!isCurrentActor()) return;
      addNotification({ title: '删除成功', message: '灵感已删除', type: 'success' });
      finishConfirmedDelete(id);
    } catch (error) {
      if (!isCurrentActor()) return;
      if (deleteRealtimeConfirmedRef.current.has(id)) {
        finishConfirmedDelete(id);
        addNotification({ title: '删除状态已核实', message: '实时更新确认该灵感已删除，列表已同步。', type: 'success' });
      } else if (error instanceof InspirationDeleteError && error.status === 404) {
        finishConfirmedDelete(id);
        addNotification({ title: '删除状态已核实', message: '服务端确认这条灵感已不存在，列表已同步。', type: 'success' });
      } else if (error instanceof InspirationDeleteError && error.status === 403) {
        addNotification({
          title: '删除失败',
          message: getUserFacingErrorMessage(error, '当前账号没有删除这条灵感的权限，请联系管理员。'),
          type: 'error',
        });
      } else {
        try {
          const status = await getInspirationDeleteStatus(id);
          if (!isCurrentActor()) return;
          if (deleteRealtimeConfirmedRef.current.has(id) || status === 'missing') {
            finishConfirmedDelete(id);
            addNotification({ title: '删除状态已核实', message: '服务端确认这条灵感已删除，列表已同步。', type: 'success' });
          } else {
            addNotification({ title: '删除未完成', message: '服务端仍保留这条灵感；可确认内容后重新操作。', type: 'warning' });
          }
        } catch {
          if (!isCurrentActor()) return;
          if (deleteRealtimeConfirmedRef.current.has(id)) {
            finishConfirmedDelete(id);
            addNotification({ title: '删除状态已核实', message: '实时更新确认该灵感已删除，列表已同步。', type: 'success' });
          } else {
            deleteUncertainRef.current.add(id);
            setDeleteVerificationIds((current) => new Set(current).add(id));
            addNotification({ title: '删除结果待确认', message: '服务端状态暂时无法读取；已暂停再次删除，请先只读核实。', type: 'warning' });
          }
        }
      }
    } finally {
      if (isCurrentActor()) {
        deleteInFlightRef.current.delete(id);
        deleteRealtimeConfirmedRef.current.delete(id);
        setDeletingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    }
  };

  const verifyInspirationDelete = (id: number) => {
    if (actorId === undefined || !deleteUncertainRef.current.has(id) || deleteVerificationInFlightRef.current.has(id)) return;
    void recoveryReadbacks.verifyDelete(actorId, id, {
      onStart: () => {
        deleteVerificationInFlightRef.current.add(id);
        setDeleteVerifyingIds((current) => new Set(current).add(id));
      },
      onRead: (status) => {
        if (deleteRealtimeConfirmedRef.current.has(id) || status === 'missing') {
          finishConfirmedDelete(id);
          addNotification({ title: '删除状态已核实', message: '服务端确认这条灵感已删除，列表已同步。', type: 'success' });
        } else {
          deleteUncertainRef.current.delete(id);
          setDeleteVerificationIds((current) => {
            const next = new Set(current);
            next.delete(id);
            return next;
          });
          addNotification({ title: '删除状态已核实', message: '服务端仍保留这条灵感；当前没有删除，可在确认后重新操作。', type: 'info' });
        }
      },
      onError: () => {
        if (deleteRealtimeConfirmedRef.current.has(id)) {
          finishConfirmedDelete(id);
          addNotification({ title: '删除状态已核实', message: '实时更新确认该灵感已删除，列表已同步。', type: 'success' });
        } else {
          addNotification({ title: '仍无法核实删除状态', message: '本次只读读取未成功；删除仍保持暂停，请稍后重试核实。', type: 'error' });
        }
      },
      onFinish: () => {
        deleteVerificationInFlightRef.current.delete(id);
        deleteRealtimeConfirmedRef.current.delete(id);
        setDeleteVerifyingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      },
    });
  };

  return { handleDelete, verifyInspirationDelete };
}
