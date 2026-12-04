import type { TopicTemplateMutationOperation } from './topicTemplateMutationRecovery';

export type RecoveryState = 'checking' | 'submitting' | 'not_found' | 'target_missing' | 'conflict' | 'unavailable' | 'processed_cleanup' | 'target_missing_cleanup' | 'rejected_cleanup' | 'rejected_mark_failed' | 'storage_blocked' | null;

export function mutationLabel(operation: TopicTemplateMutationOperation) {
  return operation === 'create' ? '创建模板' : operation === 'update' ? '更新模板' : '删除模板';
}

export function updateRecoveryDescription(recoveryState: RecoveryState) {
  return recoveryState === 'not_found'
    ? '服务端尚未找到这次模板操作。核对保留的表单内容后，只有明确点击下方按钮才会使用原请求编号重试。'
    : recoveryState === 'conflict'
      ? '模板请求编号与操作者、操作、模板或载荷不匹配。为避免覆盖，所有模板写操作保持锁定。'
      : recoveryState === 'unavailable'
        ? '模板操作结果暂时无法核实。请勿重复操作；所有模板写操作保持锁定。'
        : recoveryState === 'processed_cleanup'
          ? '服务器已确认模板操作，但恢复标记尚未安全清除。模板写操作继续锁定。'
          : recoveryState === 'target_missing_cleanup'
            ? '目标模板已不存在，但恢复标记尚未安全清除。模板写操作继续锁定。'
            : recoveryState === 'rejected_cleanup'
              ? '服务器已拒绝这次模板操作。不会自动重试，恢复标记尚未安全清除。'
              : recoveryState === 'rejected_mark_failed'
                ? '服务器已拒绝这次模板操作，但浏览器未能保存拒绝标记。请重试保存拒绝标记。'
                : recoveryState === 'storage_blocked'
                  ? '浏览器恢复信息无法安全读取或保存，因此没有发送新的模板写请求。'
                  : recoveryState === 'submitting'
                    ? '正在提交或恢复模板操作，其他模板写操作暂时锁定。'
                    : '正在只读核实上次模板操作结果，其他模板写操作暂时锁定。';
}
