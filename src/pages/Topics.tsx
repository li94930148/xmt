import { lazy, Suspense } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle, CheckSquare, Eye, FileText, Filter, Plus, Square, Trash2, XCircle } from 'lucide-react';
import { ConfirmModal } from '../components/common';
import { ActionButton, EmptyState, GlassPanel, PageHeader, PageShell, ResponsiveTableShell, SearchBar, StageProgress, StatusPill, StudioSkeletonCard } from '../components/studio';
import { getPlatformLabel } from '../platform/platform-labels';
import { formatBeijingDate, formatBeijingTime } from '../lib/utils';
import Pagination from '../components/Pagination';
import TopicSpotlightCard from '../components/xmt-ui/TopicSpotlightCard';
import { ReactBitsPageScene } from '../features/reactbits-appearance/slots/ReactBitsPageScene';
import { ReactBitsHeadingSlot } from '../features/reactbits-appearance/slots/ReactBitsHeadingSlot';
import { ReactBitsCardSlot } from '../features/reactbits-appearance/ReactBitsCardSlot';
import { ReactBitsRevealSlot } from '../features/reactbits-appearance/ReactBitsRevealSlot';
import { topicStatusLabel } from '../components/topics/topicStatusLabel';
import { getNextAction, getWorkflowStages, statusOptions, topicStatusTone } from './topics/presentation';
import { useTopicsPage } from './topics/useTopicsPage';

const TopicsBoardView = lazy(() => import('../components/topics/TopicsBoardView'));

export default function Topics() {
  const {
    topics,
    total,
    searchTerm,
    setSearchTerm,
    loading,
    loadError,
    page,
    setPage,
    limit,
    sortField,
    sortDir,
    sortAnnouncement,
    selected,
    setSelected,
    batchActionLoading,
    batchDeleteConfirmationOpen,
    setBatchDeleteConfirmationOpen,
    batchRefreshNotice,
    deleteTarget,
    setDeleteTarget,
    deleteLoading,
    deleteVerificationIds,
    deleteVerificationLoading,
    statusVerificationIds,
    statusVerificationLoading,
    navigate,
    view,
    statusFilter,
    hasPermission,
    newTopicIds,
    canCreateTopic,
    sortedTopics,
    spotlightTopics,
    pendingCount,
    activeCount,
    overdueCount,
    allSelected,
    verifyTopicStatusWrites,
    isOverdue,
    toggleSort,
    getSortButtonLabel,
    SortIcon,
    toggleSelectAll,
    toggleSelect,
    handleDeleteConfirm,
    verifyTopicDeletes,
    handleBatchDelete,
    handleBatchAudit,
    retryTopicsList,
    openBoardTopic,
    handleBoardTransition,
    setTopicsView,
    updateStatusFilter,
  } = useTopicsPage();

  return (
    <ReactBitsPageScene page="topics" fallbackClassName="bg-gradient-to-br from-studio-surface-soft/30 to-studio-primary/20"><PageShell>
      <PageHeader
        title={<ReactBitsHeadingSlot>选题管理</ReactBitsHeadingSlot>}
        description="从提报、审核到生产流转，快速判断每个内容节点卡在哪一步、谁负责、下一步做什么。"
        actions={
          canCreateTopic ? (
            <ActionButton onClick={() => navigate('/topics/add')} variant="primary">
              <Plus className="h-4 w-4" />
              提报选题
            </ActionButton>
          ) : null
        }
      />

      <div id="topics-sort-status" role="status" aria-live="polite" aria-atomic="true" className="sr-only">{sortAnnouncement}</div>

      {statusVerificationIds.size > 0 ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-amber/30 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p>有 {statusVerificationIds.size} 个选题的审核或状态更新结果暂时无法确认。只读核实前会暂停这些记录的再次审核、看板状态更新和删除，不会自动重发。</p>
          <ActionButton type="button" variant="secondary" onClick={() => void verifyTopicStatusWrites([...statusVerificationIds])} disabled={statusVerificationLoading} className="shrink-0">
            {statusVerificationLoading ? '正在只读核实…' : '只读核实'}
          </ActionButton>
        </div>
      ) : null}

      {deleteVerificationIds.size > 0 ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-amber/30 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p>有 {deleteVerificationIds.size} 个选题的删除结果暂时无法确认。核实前不会再次删除或批量修改这些记录。</p>
          <ActionButton type="button" variant="secondary" onClick={() => void verifyTopicDeletes([...deleteVerificationIds])} disabled={deleteVerificationLoading} className="shrink-0">
            {deleteVerificationLoading ? '正在只读核实…' : '只读核实'}
          </ActionButton>
        </div>
      ) : null}

      {batchRefreshNotice ? <div role="alert" className="flex flex-col gap-3 rounded-xl border border-studio-amber/30 bg-studio-amber/10 p-4 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
        <p>{batchRefreshNotice}</p>
        <ActionButton type="button" variant="secondary" onClick={() => void retryTopicsList()} disabled={loading} className="shrink-0">{loading ? '正在重新加载…' : '重新加载列表'}</ActionButton>
      </div> : null}

      {view === 'board' && loadError ? <div role="alert" data-testid="topics-board-read-error" className="flex flex-col gap-3 rounded-xl border border-studio-coral/30 bg-studio-coral/10 p-4 text-sm text-studio-coral-contrast sm:flex-row sm:items-center sm:justify-between">
        <p>{topics.length > 0 ? '看板读取失败，仍显示上次成功读取的结果。' : '看板读取失败，当前无法确认是否有符合条件的选题。'} {loadError}</p>
        <ActionButton type="button" variant="secondary" onClick={() => void retryTopicsList()} disabled={loading} className="shrink-0">{loading ? '正在重新加载…' : '重试加载选题'}</ActionButton>
      </div> : null}

      {view === 'list' ? (
        <ReactBitsRevealSlot className="block"><div className="grid gap-4 md:grid-cols-3">
          <ReactBitsCardSlot semantic="topic-card" className="p-5">
            <p className="text-xs font-semibold text-studio-text-secondary">待审核选题</p>
            <p className="mt-3 text-3xl font-bold text-studio-text-primary">{pendingCount}</p>
            <p className="mt-2 text-sm text-studio-text-secondary">需要编导或管理者处理</p>
          </ReactBitsCardSlot>
          <ReactBitsCardSlot semantic="topic-card" className="p-5">
            <p className="text-xs font-semibold text-studio-text-secondary">生产链路中</p>
            <p className="mt-3 text-3xl font-bold text-studio-text-primary">{activeCount}</p>
            <p className="mt-2 text-sm text-studio-text-secondary">创作、成片和发布阶段</p>
          </ReactBitsCardSlot>
          <ReactBitsCardSlot semantic="topic-card" className="p-5">
            <p className="text-xs font-semibold text-studio-text-secondary">临期或逾期</p>
            <p className="mt-3 text-3xl font-bold text-studio-text-primary">{overdueCount}</p>
            <p className="mt-2 text-sm text-studio-text-secondary">优先排查交付风险</p>
          </ReactBitsCardSlot>
        </div></ReactBitsRevealSlot>
      ) : null}

      {view === 'list' && spotlightTopics.length > 0 ? (
        <section aria-labelledby="priority-topics-title" className="space-y-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-studio-cyan-contrast">Priority focus</p>
            <h2 id="priority-topics-title" className="mt-1 text-lg font-semibold text-studio-text-primary">重点选题</h2>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {spotlightTopics.map((topic) => (
              <TopicSpotlightCard
                key={topic.id}
                topic={topic}
                statusLabel={topicStatusLabel(topic.status)}
                formattedTime={formatBeijingTime(topic.submitted_at || topic.created_at)}
                onOpen={() => navigate(`/topics/${topic.id}`)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <GlassPanel role="group" aria-label="选题视图切换" className="flex flex-wrap items-center gap-2 p-3">
        <button type="button" aria-pressed={view === 'list'} onClick={() => setTopicsView('list')} className={`xmt-btn min-h-10 px-3 py-2 text-sm ${view === 'list' ? 'xmt-btn-primary' : 'xmt-btn-secondary'}`}>列表</button>
        <button type="button" aria-pressed={view === 'board'} onClick={() => setTopicsView('board')} className={`xmt-btn min-h-10 px-3 py-2 text-sm ${view === 'board' ? 'xmt-btn-primary' : 'xmt-btn-secondary'}`}>看板</button>
        <span className="text-xs text-studio-text-secondary">列表和看板共用选题筛选；日历继续保留独立排期事件入口。</span>
      </GlassPanel>

      <GlassPanel className="p-4">
        <div className="grid gap-3 lg:grid-cols-[1fr_220px]">
          <SearchBar
            id="topics-search"
            name="topicsSearch"
            aria-label="搜索选题标题或描述"
            value={searchTerm}
            onChange={(event) => {
              setSearchTerm(event.target.value);
              setPage(1);
            }}
            placeholder="搜索选题标题或描述..."
          />
          <label className="relative">
            <Filter className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-studio-text-muted" />
            <select
              id="topics-status-filter"
              name="topicsStatusFilter"
              aria-label="按状态筛选选题"
              value={statusFilter}
              onChange={(event) => updateStatusFilter(event.target.value)}
              className="min-h-10 w-full appearance-none rounded-button border border-studio-border-soft bg-studio-surface-soft py-2 pl-9 pr-3 text-sm leading-snug text-studio-text-primary outline-none transition focus:border-studio-border-active focus:ring-2 focus:ring-studio-primary/20"
            >
              {statusOptions.map((option) => (
                <option key={option.value || 'all'} value={option.value} className="bg-studio-surface text-studio-text-primary">
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </GlassPanel>

      {view === 'board' ? (
        <Suspense fallback={<div role="status" className="rounded-panel border border-studio-border-soft bg-studio-surface-glass p-6 text-sm text-studio-text-secondary">正在打开选题看板…</div>}>
          <TopicsBoardView
            topics={sortedTopics}
            total={total}
            statusFilter={statusFilter}
            hasActiveQueryFilters={Boolean(searchTerm.trim() || statusFilter)}
            loading={loading}
            canUpdate={hasPermission('topic:update')}
            canAudit={hasPermission('topic:audit')}
            statusVerificationIds={statusVerificationIds}
            onClearQueryFilters={() => {
              setSearchTerm('');
              updateStatusFilter('');
            }}
            onOpenTopic={openBoardTopic}
            onTransition={handleBoardTransition}
          />
        </Suspense>
      ) : <ResponsiveTableShell footer={<Pagination page={page} total={total} limit={limit} onChange={setPage} />}>
          <table className="w-full min-w-max">
            <thead>
              <tr className="border-b border-studio-border-soft bg-studio-surface-soft text-left text-xs font-semibold uppercase text-studio-text-secondary">
                <th className="w-12 px-4 py-3">
                  <ActionButton
                    type="button"
                    variant="icon"
                    onClick={toggleSelectAll}
                    className="h-10 w-10 min-h-10 min-w-10 p-0"
                    aria-label={allSelected ? '取消全选选题' : '选择全部选题'}
                    aria-pressed={allSelected}
                  >
                    {allSelected ? <CheckSquare className="h-4 w-4 text-studio-cyan" /> : <Square className="h-4 w-4" />}
                  </ActionButton>
                </th>
                <th aria-sort={sortField === 'title' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined} className="px-4 py-3">
                  <ActionButton type="button" variant="ghost" aria-label={getSortButtonLabel('title')} onClick={() => toggleSort('title')} className="min-h-10 min-w-10 justify-start px-1 py-2 text-xs">
                    选题 <SortIcon field="title" />
                  </ActionButton>
                </th>
                <th className="px-4 py-3">负责人</th>
                <th className="px-4 py-3">平台</th>
                <th aria-sort={sortField === 'submitted_at' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined} className="px-4 py-3">
                  <ActionButton type="button" variant="ghost" aria-label={getSortButtonLabel('submitted_at')} onClick={() => toggleSort('submitted_at')} className="min-h-10 min-w-10 justify-start px-1 py-2 text-xs">
                    提交时间 <SortIcon field="submitted_at" />
                  </ActionButton>
                </th>
                <th aria-sort={sortField === 'deadline' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined} className="px-4 py-3">
                  <ActionButton type="button" variant="ghost" aria-label={getSortButtonLabel('deadline')} onClick={() => toggleSort('deadline')} className="min-h-10 min-w-10 justify-start px-1 py-2 text-xs">
                    截止 <SortIcon field="deadline" />
                  </ActionButton>
                </th>
                <th className="px-4 py-3">流程</th>
                <th aria-sort={sortField === 'status' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined} className="px-4 py-3">
                  <ActionButton type="button" variant="ghost" aria-label={getSortButtonLabel('status')} onClick={() => toggleSort('status')} className="min-h-10 min-w-10 justify-start px-1 py-2 text-xs">
                    状态 <SortIcon field="status" />
                  </ActionButton>
                </th>
                <th className="sticky right-0 z-10 bg-studio-surface px-4 py-3">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-studio-border-soft">
              {loading ? (
                <tr>
                  <td colSpan={9} className="p-5">
                    <div role="status" aria-live="polite" aria-atomic="true">
                      <span className="sr-only">正在加载选题列表…</span>
                      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {Array.from({ length: 6 }).map((_, index) => (
                          <StudioSkeletonCard key={index} />
                        ))}
                      </div>
                    </div>
                  </td>
                </tr>
              ) : loadError ? (
                <tr>
                  <td colSpan={9} className="p-6">
                    <EmptyState
                      icon={AlertTriangle}
                      title="获取选题列表失败"
                      titleLevel={2}
                      description={loadError}
                      actionLabel="重试"
                      onAction={() => { void retryTopicsList(); }}
                    />
                  </td>
                </tr>
              ) : sortedTopics.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-6">
                    <EmptyState
                      icon={FileText}
                      title="暂无选题"
                      titleLevel={2}
                      description={searchTerm || statusFilter ? '没有匹配当前筛选条件的选题。' : '提报选题后会在这里进入生产链路。'}
                      actionLabel={searchTerm || statusFilter ? '清除筛选' : undefined}
                      onAction={
                        searchTerm || statusFilter
                          ? () => {
                              setSearchTerm('');
                              updateStatusFilter('');
                            }
                          : undefined
                      }
                    />
                  </td>
                </tr>
              ) : (
                sortedTopics.map((topic) => {
                  const selectedRow = selected.has(topic.id);
                  const nextAction = getNextAction(topic);

                  return (
                    <tr
                      key={topic.id}
                      className={`group transition hover:bg-studio-surface-soft ${
                        selectedRow ? 'bg-studio-primary/[0.055]' : ''
                      } ${newTopicIds.has(topic.id) ? 'animate-new-item new-item-highlight' : ''}`}
                    >
                      <td className="px-4 py-4">
                        <ActionButton
                          type="button"
                          variant="icon"
                          onClick={() => toggleSelect(topic.id)}
                          className="h-10 w-10 min-h-10 min-w-10 p-0"
                          aria-label={`${selectedRow ? '取消选择' : '选择'}选题：${topic.title}`}
                          aria-pressed={selectedRow}
                        >
                          {selectedRow ? <CheckSquare className="h-4 w-4 text-studio-cyan" /> : <Square className="h-4 w-4 text-studio-text-muted" />}
                        </ActionButton>
                      </td>
                      <td className="max-w-[280px] px-4 py-4">
                        <div className="flex items-center gap-2">
                          {isOverdue(topic) ? <AlertTriangle className="h-4 w-4 shrink-0 text-studio-coral" /> : null}
                          <ActionButton
                            type="button"
                            variant="ghost"
                            onClick={() => navigate(`/topics/${topic.id}`)}
                            className="h-10 min-h-10 min-w-0 justify-start p-0 text-left text-sm font-semibold text-studio-text-primary transition hover:text-studio-cyan-contrast"
                          >
                            {topic.title}
                          </ActionButton>
                        </div>
                        <p className="mt-1 truncate text-xs text-studio-text-secondary">提报：{topic.creator_name || '-'}</p>
                        <div className="mt-2 flex min-w-0 items-center gap-2">
                          <span className="shrink-0 text-[10px] font-medium text-studio-text-secondary">下一步</span>
                          <ActionButton
                            type="button"
                            variant="secondary"
                            onClick={() => navigate(nextAction.path)}
                            className="min-h-10 min-w-0 gap-1 px-2.5 py-1 text-xs leading-snug text-studio-text-secondary transition hover:border-studio-border-active hover:text-studio-text-primary"
                          >
                            {nextAction.label}
                            <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                          </ActionButton>
                        </div>
                      </td>
                      <td className="px-4 py-4 text-sm text-studio-text-secondary">{topic.assignee_name || '未指派'}</td>
                      <td className="px-4 py-4 text-sm text-studio-text-secondary">{getPlatformLabel(topic.platform) || '-'}</td>
                      <td className="px-4 py-4 text-sm text-studio-text-secondary">{formatBeijingTime(topic.submitted_at || topic.created_at)}</td>
                      <td className={`px-4 py-4 text-sm ${isOverdue(topic) ? 'text-studio-coral' : 'text-studio-text-secondary'}`}>
                        {formatBeijingDate(topic.deadline)}
                      </td>
                      <td className="w-56 px-4 py-4">
                        <StageProgress stages={getWorkflowStages(topic.status)} />
                      </td>
                      <td className="px-4 py-4">
                        <StatusPill tone={topicStatusTone[topic.status] || 'muted'}>{topicStatusLabel(topic.status)}</StatusPill>
                      </td>
                      <td className="sticky right-0 z-10 bg-studio-surface px-4 py-4">
                        <div className="flex items-center gap-1 opacity-70 transition group-hover:opacity-100">
                          <ActionButton
                            type="button"
                            variant="icon"
                            onClick={() => navigate(`/topics/${topic.id}`)}
                            className="h-10 w-10 min-h-10 min-w-10 p-2 text-studio-text-muted transition hover:bg-studio-surface-soft hover:text-studio-cyan-contrast"
                            title="查看"
                            aria-label={`查看选题 ${topic.title}`}
                          >
                            <Eye className="h-4 w-4" />
                          </ActionButton>
                          <ActionButton
                            type="button"
                            variant="icon"
                            onClick={() => setDeleteTarget(topic)}
                            disabled={deleteVerificationIds.has(topic.id) || statusVerificationIds.has(topic.id)}
                            className="h-10 w-10 min-h-10 min-w-10 p-2 text-studio-text-muted transition hover:bg-studio-coral-soft hover:text-studio-coral-contrast"
                            title={deleteVerificationIds.has(topic.id) || statusVerificationIds.has(topic.id) ? '只读核实后才能删除' : '删除'}
                            aria-label={`删除选题 ${topic.title}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </ActionButton>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
      </ResponsiveTableShell>}

      {selected.size > 0 ? (
        <GlassPanel className="fixed bottom-6 left-1/2 z-page-overlay flex -translate-x-1/2 flex-wrap items-center gap-3 px-4 py-3">
          <span className="text-sm font-semibold text-studio-text-primary">已选 {selected.size} 个选题</span>
          <ActionButton onClick={() => handleBatchAudit('approved')} disabled={batchActionLoading || [...selected].some((id) => statusVerificationIds.has(id) || deleteVerificationIds.has(id))} className="px-3 py-2">
            <CheckCircle className="h-4 w-4" />
            {batchActionLoading ? '正在处理…' : '通过'}
          </ActionButton>
          <ActionButton onClick={() => handleBatchAudit('rejected')} disabled={batchActionLoading || [...selected].some((id) => statusVerificationIds.has(id) || deleteVerificationIds.has(id))} className="border-studio-coral-soft px-3 py-2 text-studio-coral-contrast hover:bg-studio-coral-soft">
            <XCircle className="h-4 w-4" />
            {batchActionLoading ? '正在处理…' : '驳回'}
          </ActionButton>
          <ActionButton onClick={() => setBatchDeleteConfirmationOpen(true)} disabled={batchActionLoading || [...selected].some((id) => statusVerificationIds.has(id) || deleteVerificationIds.has(id))} variant="danger" className="px-3 py-2">
            <Trash2 className="h-4 w-4" />
            {batchActionLoading ? '正在处理…' : '删除'}
          </ActionButton>
          <ActionButton onClick={() => setSelected(new Set())} disabled={batchActionLoading} variant="ghost" className="px-3 py-2">
            取消选择
          </ActionButton>
        </GlassPanel>
      ) : null}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirm}
        loading={deleteLoading}
        confirmDisabled={Boolean(deleteTarget && (deleteVerificationIds.has(deleteTarget.id) || statusVerificationIds.has(deleteTarget.id)))}
        variant="danger"
        title="确认删除"
        confirmText="确认删除"
        cancelText="取消"
        description={deleteTarget ? statusVerificationIds.has(deleteTarget.id) ? (
          <p>该选题的审核或状态更新结果待核实。页面只读核实完成前不会删除。</p>
        ) : deleteVerificationIds.has(deleteTarget.id) ? (
          <div className="space-y-3">
            <p>删除请求结果不明确，已暂停重复删除。请先只读核实服务器记录。</p>
            <ActionButton type="button" variant="secondary" onClick={() => void verifyTopicDeletes([deleteTarget.id])} disabled={deleteVerificationLoading}>
              {deleteVerificationLoading ? '正在只读核实…' : '只读核实'}
            </ActionButton>
          </div>
        ) : `确定要删除选题“${deleteTarget.title}”吗？` : ''}
      />
      <ConfirmModal
        open={batchDeleteConfirmationOpen}
        title={`确认删除选中的 ${selected.size} 个选题？`}
        description="删除选题后无法恢复。系统会逐条处理并核实结果，已成功删除的项目不会重复提交。"
        confirmText={`删除 ${selected.size} 个选题`}
        variant="danger"
        loading={batchActionLoading}
        onCancel={() => setBatchDeleteConfirmationOpen(false)}
        onConfirm={() => {
          setBatchDeleteConfirmationOpen(false);
          void handleBatchDelete();
        }}
      />
    </PageShell></ReactBitsPageScene>
  );
}
