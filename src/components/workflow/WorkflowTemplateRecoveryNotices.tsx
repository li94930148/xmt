import { ReactBitsButtonSlot } from '../../features/reactbits-appearance/ReactBitsButtonSlot';
import type { WorkflowTemplateDeleteRecovery } from '../../pages/workflowTemplateDeleteRecovery';
import type { WorkflowTemplateCreateRecovery } from '../../pages/workflowTemplateCreateRecovery';
import type { WorkflowTemplateUpdateRecovery } from '../../pages/workflowTemplateUpdateRecovery';

export type WorkflowTemplateDeleteRecoveryNoticeState = 'submitting' | 'checking' | 'unavailable' | null;
export type WorkflowTemplateCreateRecoveryNoticeState = 'submitting' | 'checking' | 'not_found' | 'unavailable' | 'conflict' | null;
export type WorkflowTemplateUpdateRecoveryNoticeState = 'submitting' | 'checking' | 'not_found' | 'unavailable' | 'conflict' | 'rejected' | 'confirmed' | null;

export type WorkflowTemplateRefreshFailure = {
  action: '创建' | '更新' | '删除';
  name: string;
} | null;

export type WorkflowTemplateDetailLoadFailure = {
  id: number;
  name: string;
} | null;

type WorkflowTemplateRecoveryNoticesProps = {
  templateListRefreshing: boolean;
  templateListLoadFailed: boolean;
  confirmedTemplateRefreshFailure: WorkflowTemplateRefreshFailure;
  onReloadTemplates: () => void;
  updateRecoveryInvalid: boolean;
  authScopeReady: boolean;
  createRecoveryNotice: string | null;
  pendingCreateRecovery: boolean;
  createRecoveryInvalid: boolean;
  deleteRecoveryInvalid: boolean;
  pendingDeleteRecovery: WorkflowTemplateDeleteRecovery | null;
  deleteRecoveryState: WorkflowTemplateDeleteRecoveryNoticeState;
  deleteRecoveryNotice: string | null;
  deleteLoading: boolean;
  canManageTemplates: boolean;
  onVerifyDelete: (recovery: WorkflowTemplateDeleteRecovery) => void;
  templateDetailLoadFailure: WorkflowTemplateDetailLoadFailure;
  templateActionsBlocked: boolean;
  templateActionDisabledReason: string;
  templateDetailLoadingId: number | null;
  onReloadTemplateDetail: (id: number, name: string) => void;
  onDismissTemplateDetailFailure: () => void;
};

export default function WorkflowTemplateRecoveryNotices({
  templateListRefreshing,
  templateListLoadFailed,
  confirmedTemplateRefreshFailure,
  onReloadTemplates,
  updateRecoveryInvalid,
  authScopeReady,
  createRecoveryNotice,
  pendingCreateRecovery,
  createRecoveryInvalid,
  deleteRecoveryInvalid,
  pendingDeleteRecovery,
  deleteRecoveryState,
  deleteRecoveryNotice,
  deleteLoading,
  canManageTemplates,
  onVerifyDelete,
  templateDetailLoadFailure,
  templateActionsBlocked,
  templateActionDisabledReason,
  templateDetailLoadingId,
  onReloadTemplateDetail,
  onDismissTemplateDetailFailure,
}: WorkflowTemplateRecoveryNoticesProps) {
  return (
    <>
      {templateListRefreshing && !templateListLoadFailed ? (
        <p role="status" className="text-sm text-studio-text-secondary">
          正在重新加载审批流模板列表；刷新完成前，暂不能创建、编辑或删除。
        </p>
      ) : null}

      {templateListLoadFailed ? (
        <section role="alert" className="rounded-xl border border-studio-amber/50 bg-studio-amber/10 p-4 text-sm text-studio-text-secondary">
          <p>
            {confirmedTemplateRefreshFailure
              ? confirmedTemplateRefreshFailure.action === '删除'
                ? `服务器已确认模板“${confirmedTemplateRefreshFailure.name}”删除成功，已从当前列表移除，但列表未刷新；请只重新加载列表，不要重复删除。`
                : `服务器已确认模板“${confirmedTemplateRefreshFailure.name}”${confirmedTemplateRefreshFailure.action}成功，内容已保存，但列表未刷新；请只重新加载列表，不要重复提交。`
              : '审批流模板列表读取失败，当前无法确认是否有可用模板。请重新加载列表。'}
          </p>
          <ReactBitsButtonSlot
            type="button"
            variant="secondary"
            disabled={templateListRefreshing}
            onClick={onReloadTemplates}
            aria-label="重新加载审批流模板列表"
            className="mt-3"
          >
            {templateListRefreshing ? '正在重新加载…' : '重新加载列表'}
          </ReactBitsButtonSlot>
        </section>
      ) : null}

      {updateRecoveryInvalid ? (
        <section role="alert" className="rounded-xl border border-studio-coral/40 bg-studio-coral/5 p-4 text-sm text-studio-text-secondary">
          <p>上次审批流更新的恢复信息不可安全读取；为避免重复写入，当前账号的模板操作已暂停。</p>
        </section>
      ) : null}

      {authScopeReady && ((createRecoveryNotice && !pendingCreateRecovery) || createRecoveryInvalid) ? (
        <section role="alert" className="rounded-xl border border-studio-amber/50 bg-studio-amber/10 p-4 text-sm text-studio-text-secondary">
          <p>{createRecoveryInvalid
            ? '上次审批流模板创建恢复记录无法读取。为避免重复创建，创建操作已暂停；请保留当前账号并联系管理员核对模板列表。'
            : createRecoveryNotice}</p>
        </section>
      ) : null}

      {authScopeReady && deleteRecoveryInvalid ? (
        <section role="alert" className="rounded-xl border border-studio-coral/40 bg-studio-coral/5 p-4 text-sm text-studio-text-secondary">
          上次审批流模板删除恢复记录无法安全读取；为避免重复删除，当前账号的模板写入已暂停。
        </section>
      ) : null}

      {authScopeReady && pendingDeleteRecovery ? (
        <section role="alert" className="rounded-xl border border-studio-amber/50 bg-studio-amber/10 p-4 text-sm text-studio-text-secondary">
          <p>{deleteRecoveryNotice || (deleteRecoveryState === 'submitting'
            ? `正在提交删除“${pendingDeleteRecovery.name}”；恢复记录已保存在当前标签页。`
            : '正在只读核实上次审批流模板删除结果；核实期间不会重复提交。')}</p>
          {deleteRecoveryState === 'unavailable' ? (
            <ReactBitsButtonSlot
              type="button"
              variant="secondary"
              disabled={deleteLoading || !canManageTemplates}
              onClick={() => onVerifyDelete(pendingDeleteRecovery)}
              aria-label="只读核实审批流模板删除结果"
              className="mt-3"
            >
              只读核实删除状态
            </ReactBitsButtonSlot>
          ) : null}
        </section>
      ) : null}

      {templateDetailLoadFailure ? (
        <section role="alert" className="rounded-xl border border-studio-amber/50 bg-studio-amber/10 p-4 text-sm text-studio-text-secondary">
          <p>
            审批流模板“{templateDetailLoadFailure.name}”详情读取失败，编辑器尚未打开，当前内容未修改。可重新读取模板详情；此操作只发送读取请求，不会保存或重复提交。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <ReactBitsButtonSlot
              type="button"
              variant="secondary"
              disabled={templateActionsBlocked}
              title={templateActionsBlocked ? templateActionDisabledReason : undefined}
              onClick={() => onReloadTemplateDetail(templateDetailLoadFailure.id, templateDetailLoadFailure.name)}
              aria-label={`重新读取审批流模板“${templateDetailLoadFailure.name}”详情`}
            >
              {templateDetailLoadingId === templateDetailLoadFailure.id ? '正在重新读取…' : '重新读取模板详情'}
            </ReactBitsButtonSlot>
            <ReactBitsButtonSlot
              type="button"
              variant="ghost"
              disabled={templateDetailLoadingId === templateDetailLoadFailure.id}
              onClick={onDismissTemplateDetailFailure}
              aria-label={`关闭模板“${templateDetailLoadFailure.name}”详情读取提示`}
            >
              关闭提示
            </ReactBitsButtonSlot>
          </div>
        </section>
      ) : null}
    </>
  );
}

type WorkflowTemplateRecoveryFooterProps = {
  updateRecovery: WorkflowTemplateUpdateRecovery | null;
  updateRecoveryState: WorkflowTemplateUpdateRecoveryNoticeState;
  updateRecoveryNotice: string | null;
  updateVerifyInFlight: boolean;
  createRecovery: WorkflowTemplateCreateRecovery | null;
  createRecoveryState: WorkflowTemplateCreateRecoveryNoticeState;
  createRecoveryNotice: string | null;
  createVerifyInFlight: boolean;
  updateRecoveryInvalid: boolean;
  createRecoveryInvalid: boolean;
  canManageTemplates: boolean;
  savingTemplate: boolean;
  onRetryUpdate: (recovery: WorkflowTemplateUpdateRecovery) => void;
  onVerifyUpdate: (recovery: WorkflowTemplateUpdateRecovery) => void;
  onClearUpdate: () => void;
  onRetryCreate: () => void;
  onVerifyCreate: (recovery: WorkflowTemplateCreateRecovery, allowConflict: boolean) => void;
};

export function WorkflowTemplateRecoveryFooter({
  updateRecovery,
  updateRecoveryState,
  updateRecoveryNotice,
  updateVerifyInFlight,
  createRecovery,
  createRecoveryState,
  createRecoveryNotice,
  createVerifyInFlight,
  updateRecoveryInvalid,
  createRecoveryInvalid,
  canManageTemplates,
  savingTemplate,
  onRetryUpdate,
  onVerifyUpdate,
  onClearUpdate,
  onRetryCreate,
  onVerifyCreate,
}: WorkflowTemplateRecoveryFooterProps) {
  if (updateRecovery) {
    return (
      <div role="alert" className="space-y-3 text-sm text-studio-text-secondary">
        <p>
          {updateRecoveryNotice || (updateRecoveryState === 'submitting'
            ? '正在提交本次更新；账号、模板、请求编号、指纹和完整原内容已安全保存。'
            : updateRecoveryState === 'checking'
              ? '正在只读核实原模板更新结果；原模板编辑器保持锁定。'
              : updateRecoveryState === 'not_found'
                ? '服务器暂未找到这次更新记录。原内容、原模板快照与请求编号已保留；如需继续，只能使用相同请求编号和原内容显式重试。'
                : updateRecoveryState === 'conflict'
                  ? '更新记录与模板当前内容不一致；为避免覆盖其他改动，原模板编辑器保持锁定。'
                  : updateRecoveryState === 'rejected'
                    ? '本次更新已明确被拒绝，但恢复标记仍保留；不会再次提交。可只读核实，或确认清理此标记。'
                    : updateRecoveryState === 'confirmed'
                      ? updateRecoveryNotice || '本次更新结果已核实；恢复标记尚未清理，当前窗口保持锁定。'
                      : '暂时无法核实上次更新结果；恢复记录已保留，原模板编辑器保持锁定。')}
        </p>
        <div className="flex flex-wrap gap-2">
          {updateRecoveryState === 'not_found' && !updateRecovery.rejected ? (
            <ReactBitsButtonSlot
              type="button"
              variant="primary"
              disabled={!canManageTemplates || savingTemplate}
              onClick={() => onRetryUpdate(updateRecovery)}
              aria-label="使用同一请求编号安全重试"
            >
              使用同一请求编号安全重试
            </ReactBitsButtonSlot>
          ) : null}
          {updateRecoveryState === 'unavailable' || updateRecoveryState === 'conflict' || updateRecoveryState === 'rejected' || updateRecoveryState === 'confirmed' ? (
            <ReactBitsButtonSlot
              type="button"
              variant="secondary"
              disabled={updateVerifyInFlight}
              onClick={() => onVerifyUpdate(updateRecovery)}
              aria-label="只读核实更新结果"
            >
              只读核实更新结果
            </ReactBitsButtonSlot>
          ) : null}
          {updateRecoveryState === 'rejected' || updateRecoveryState === 'confirmed' ? (
            <ReactBitsButtonSlot
              type="button"
              variant="secondary"
              onClick={onClearUpdate}
              aria-label={updateRecoveryState === 'confirmed' ? '重试清理已确认的更新恢复标记' : '清理已拒绝的更新恢复标记'}
            >
              {updateRecoveryState === 'confirmed' ? '重试清理恢复标记' : '清理已拒绝的恢复标记'}
            </ReactBitsButtonSlot>
          ) : null}
        </div>
      </div>
    );
  }

  if (createRecovery) {
    return (
      <div role="alert" className="space-y-3 text-sm text-studio-text-secondary">
        <p>
          {createRecoveryNotice || (createRecoveryState === 'submitting'
            ? '正在提交本次创建；恢复编号与原表单已安全保存。'
            : createRecoveryState === 'checking'
              ? '正在只读核实上次创建结果；核实期间不会再次提交。'
              : createRecoveryState === 'not_found'
                ? '服务器暂未找到对应记录。可使用相同请求编号安全重试；请求内容保持不变。'
                : createRecoveryState === 'conflict'
                  ? '请求编号存在冲突。为避免重复创建，已暂停重试；请先核对模板列表和账号。'
                  : '暂时无法核实上次创建结果。恢复编号已保留；核实前不会再次提交。')}
        </p>
        <div className="flex flex-wrap gap-2">
          {createRecoveryState === 'not_found' ? (
            <ReactBitsButtonSlot
              type="button"
              variant="primary"
              disabled={!canManageTemplates || savingTemplate}
              onClick={onRetryCreate}
              aria-label="使用同一请求编号安全重试"
            >
              使用同一请求编号安全重试
            </ReactBitsButtonSlot>
          ) : null}
          {createRecoveryState === 'unavailable' || createRecoveryState === 'conflict' ? (
            <ReactBitsButtonSlot
              type="button"
              variant="secondary"
              disabled={createVerifyInFlight}
              onClick={() => onVerifyCreate(createRecovery, createRecoveryState === 'conflict')}
              aria-label="只读核实创建结果"
            >
              只读核实创建结果
            </ReactBitsButtonSlot>
          ) : null}
        </div>
      </div>
    );
  }

  if (updateRecoveryInvalid) {
    return <div role="alert" className="text-sm text-studio-text-secondary">上次更新的恢复信息不可读取。为避免重复写入，当前窗口保持锁定。</div>;
  }

  if (createRecoveryInvalid) {
    return <div role="alert" className="text-sm text-studio-text-secondary">上次创建的恢复信息不可读取。为避免重复创建，当前窗口保持锁定。</div>;
  }

  return undefined;
}
