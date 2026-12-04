import { FileText } from 'lucide-react';
import { ActionButton, EmptyState, GlassPanel, PageHeader, PageShell } from '../components/studio';
import { ConfirmModal, LoadingState } from '../components/common';
import { useTemplateManagement } from './useTemplateManagement';

export default function TemplateManagement() {
  const {
    templates,
    pendingDelete,
    setPendingDelete,
    editingId,
    form,
    setForm,
    loading,
    busy,
    notice,
    refreshFailed,
    initialLoadFailed,
    baselineConflicted,
    activeRecovery,
    recoveryState,
    recoveryError,
    storageBlocked,
    writesLocked,
    updateRecoveryDescription,
    mutationLabel,
    save,
    remove,
    edit,
    cancelEdit,
    retryRefresh,
    retryStatusCheck,
    retryOriginalRequest,
    retryRecoveryCleanup,
    retryConflictedDraft,
  } = useTemplateManagement();

  return <PageShell>
    <div><PageHeader title="选题模板" /><p className="mt-2 text-sm text-studio-text-secondary">管理团队可复用的选题内容结构。</p></div>
    {activeRecovery ? <div role="alert" data-testid="template-mutation-recovery" className="space-y-3 rounded-xl border border-studio-amber/30 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast">
      <p className="font-medium">{updateRecoveryDescription}</p>
      <div className="rounded-lg border border-studio-border-soft bg-studio-surface/70 p-3 text-studio-text-secondary">
        <p>操作：{mutationLabel(activeRecovery.operation)}{activeRecovery.targetId ? ` · 模板 #${activeRecovery.targetId}` : ''}</p>
        <p className="mt-1">原请求编号：<span className="font-mono text-xs">{activeRecovery.requestId}</span></p>
        {activeRecovery.operation !== 'delete' ? <p className="mt-1">原表单内容仍保留在左侧，重试会使用保存时的规范化载荷。</p> : null}
      </div>
      {recoveryError ? <p className="text-studio-text-secondary">{recoveryError}</p> : null}
      <div className="flex flex-wrap gap-2">
        {recoveryState === 'not_found' && !activeRecovery.rejected ? <ActionButton type="button" variant="primary" disabled={busy} onClick={retryOriginalRequest}>使用原请求重试</ActionButton> : null}
        {recoveryState === 'processed_cleanup' || recoveryState === 'target_missing_cleanup' || recoveryState === 'rejected_cleanup' || recoveryState === 'rejected_mark_failed' ? <ActionButton type="button" variant="secondary" disabled={busy} onClick={retryRecoveryCleanup}>{recoveryState === 'rejected_mark_failed' ? '重试保存拒绝标记' : '重试清理恢复标记'}</ActionButton> : null}
        {recoveryState !== 'processed_cleanup' && recoveryState !== 'target_missing_cleanup' && recoveryState !== 'rejected_cleanup' && recoveryState !== 'rejected_mark_failed' && recoveryState !== 'storage_blocked' ? <ActionButton type="button" variant="secondary" disabled={busy || recoveryState === 'checking' || recoveryState === 'submitting'} onClick={retryStatusCheck}>{recoveryState === 'checking' ? '正在核实…' : '只读重新核实'}</ActionButton> : null}
        {recoveryState === 'storage_blocked' ? <ActionButton type="button" variant="secondary" onClick={() => window.location.reload()}>重新检查</ActionButton> : null}
      </div>
    </div> : recoveryState === 'storage_blocked' ? <div role="alert" className="space-y-3 rounded-xl border border-studio-amber/30 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast"><p className="font-medium">{updateRecoveryDescription}</p>{recoveryError ? <p>{recoveryError}</p> : null}<ActionButton type="button" variant="secondary" onClick={() => window.location.reload()}>重新检查</ActionButton></div> : null}
    {notice ? <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-button border border-studio-border-soft bg-studio-surface-soft px-4 py-3 text-sm text-studio-text-primary"><span>{notice}</span>{refreshFailed && !(initialLoadFailed && templates.length === 0) ? <ActionButton type="button" variant="ghost" disabled={busy || Boolean(activeRecovery)} onClick={() => void retryRefresh()}>重新加载列表</ActionButton> : null}</div> : null}
    {baselineConflicted ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-button border border-studio-amber/30 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast"><span>当前模板已被其他操作更新；本次没有覆盖新版本，表单草稿仍保留。请重新读取模板后再继续。</span><ActionButton type="button" variant="secondary" disabled={busy} onClick={retryConflictedDraft}>重新读取当前模板</ActionButton></div> : null}
    <div className="grid gap-6 lg:grid-cols-2">
      <GlassPanel className="studio-sheen p-6">
        <h2 className="mb-5 text-lg font-semibold text-studio-text-primary">{editingId === null ? '新建模板' : '编辑模板'}</h2>
        <form onSubmit={(event) => void save(event)} className="space-y-4" aria-busy={writesLocked || loading}>
          <fieldset disabled={writesLocked || loading} className="m-0 min-w-0 space-y-4 border-0 p-0">
            <label className="block text-sm text-studio-text-secondary">名称<input required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className="xmt-field mt-2 w-full" /></label>
            <label className="block text-sm text-studio-text-secondary">平台<input value={form.platform} onChange={(event) => setForm((current) => ({ ...current, platform: event.target.value }))} placeholder="留空表示通用" className="xmt-field mt-2 w-full" /></label>
            <label className="block text-sm text-studio-text-secondary">说明<textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} rows={2} className="xmt-field mt-2 w-full" /></label>
            <label className="block text-sm text-studio-text-secondary">模板正文<textarea required value={form.template_data} onChange={(event) => setForm((current) => ({ ...current, template_data: event.target.value }))} rows={8} className="xmt-field mt-2 w-full" /></label>
            <div className="flex flex-wrap gap-3"><ActionButton disabled={writesLocked || loading || baselineConflicted} type="submit" variant="primary">保存模板</ActionButton>{editingId !== null ? <ActionButton type="button" disabled={writesLocked || loading} onClick={cancelEdit}>取消编辑</ActionButton> : null}</div>
          </fieldset>
        </form>
      </GlassPanel>
      <GlassPanel className="studio-sheen p-6">
        <h2 className="mb-5 text-lg font-semibold text-studio-text-primary">已有模板</h2>
        {loading ? <LoadingState text="正在加载模板…" /> : initialLoadFailed && templates.length === 0 ? (
          <div className="space-y-3">
            <p role="status" className="text-sm text-studio-text-secondary">列表读取失败，暂时无法确认已有模板。请重新加载列表后再试。</p>
            <ActionButton type="button" variant="secondary" disabled={busy || Boolean(activeRecovery)} onClick={() => void retryRefresh()}>
              {busy ? '正在重新加载…' : '重新加载列表'}
            </ActionButton>
          </div>
        ) : templates.length === 0 ? <EmptyState icon={FileText} title="还没有选题模板" description="在左侧创建团队的第一个选题模板。" /> : <ul className="space-y-3">{templates.map((template) => <li key={template.id} className="rounded-card border border-studio-border-soft bg-studio-surface-soft p-4 transition-colors hover:border-studio-border-active"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="font-medium text-studio-text-primary">{template.name}</p><p className="mt-1 text-sm text-studio-text-secondary">{template.platform || '通用'} · {template.creator_name || '团队成员'}</p>{template.description ? <p className="mt-2 text-sm text-studio-text-secondary">{template.description}</p> : null}</div><div className="flex shrink-0 gap-2"><ActionButton type="button" variant="ghost" disabled={busy || Boolean(activeRecovery) || storageBlocked} onClick={() => edit(template)}>编辑</ActionButton><ActionButton type="button" variant="danger" disabled={busy || Boolean(activeRecovery) || storageBlocked} onClick={() => setPendingDelete(template)}>删除</ActionButton></div></div></li>)}</ul>}
      </GlassPanel>
    </div>
    <ConfirmModal
      open={Boolean(pendingDelete)}
      title="确认删除选题模板？"
      description={pendingDelete ? pendingDelete.base_fingerprint
        ? `删除“${pendingDelete.name}”？已有选题不会被删除。`
        : `无法安全删除“${pendingDelete.name}”：当前模板缺少有效版本标记，请重新加载列表后再试。`
        : undefined}
      confirmText="删除模板"
      variant="danger"
      loading={busy}
      confirmDisabled={!pendingDelete?.base_fingerprint}
      onCancel={() => setPendingDelete(null)}
      onConfirm={async () => {
        if (!pendingDelete) return;
        await remove(pendingDelete);
        setPendingDelete(null);
      }}
    />
  </PageShell>;
}
