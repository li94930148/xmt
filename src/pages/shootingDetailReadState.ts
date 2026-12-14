import { getUserFacingErrorMessage } from '../lib/userFacingError';

export type ShootingDetailReadFailure =
  | { kind: 'not_found'; message: string }
  | { kind: 'forbidden'; message: string }
  | { kind: 'temporary'; message: string }
  | { kind: 'rejected'; message: string };

export function classifyShootingDetailReadFailure(error: unknown): ShootingDetailReadFailure {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 404) {
    return { kind: 'not_found', message: '这条成片制作记录不存在或已被删除。' };
  }
  if (status === 403) {
    return {
      kind: 'forbidden',
      message: getUserFacingErrorMessage(error, '你没有查看这条成片制作记录的权限，请联系管理员确认授权。'),
    };
  }

  const retryable = typeof status !== 'number'
    || status === 0
    || [408, 425, 429].includes(status)
    || status >= 500;
  if (retryable) {
    return {
      kind: 'temporary',
      message: getUserFacingErrorMessage(error, '暂时无法读取成片详情，请检查连接后重试。'),
    };
  }

  return {
    kind: 'rejected',
    message: getUserFacingErrorMessage(error, '成片详情请求未能处理，请检查记录编号或联系管理员。'),
  };
}
