import { lazy, Suspense, useCallback, useState, useEffect, useRef } from 'react';
import PageHeading from '@/components/common/PageHeading';
import { useParams, useNavigate } from 'react-router-dom';
import { useAppStore, useAuthStore } from '../store';
import { getPublishingById, getPublishingScriptVersions, syncPublishingPublishedArchive } from '../api';
import type { WorkflowDocumentVersion } from '../api';
import { ChevronLeft, FileText, Camera, Send, Clock, Save, CheckCircle, ArrowRight, ExternalLink } from 'lucide-react';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { formatBeijingTime, formatBeijingDate } from '../lib/utils';
import { getUserFacingErrorMessage } from '../lib/userFacingError';
import { normalizeLegacyEditorHtmlTheme } from '../utils/editorTheme';
import { sanitizeHtml } from '../utils/sanitizeHtml';
import { ActionButton, PageShell } from '../components/studio';
import { useCompactEditorToolbar } from '../hooks/useCompactEditorToolbar';
import { getWorkflowStatusLabel, isKnownWorkflowStatus } from '../platform/workflow-status-labels';
import { getPlatformLabel } from '../platform/platform-labels';
import { workflowScriptSourceLabel, workflowScriptSourceTimestamp } from '../utils/workflow-script-source';
import { productionSourceSnapshotHref } from '../lib/productionSourceSnapshot';
import { usePermission } from '../hooks/usePermission';
import { useRouteNavigationGuard, type RouteNavigationAttempt } from '../hooks/useRouteNavigationGuard';
import ConfirmModal from '../components/common/ConfirmModal';
import LoadingState from '../components/common/LoadingState';
import type { PublishingDetailData } from './publishing/publishingDetailTypes';
import { usePublishingDetailScriptSaveWorkflow } from './publishing/usePublishingDetailScriptSaveWorkflow';

const ContentEditor = lazy(() => import('../components/ContentEditor'));

const WORKFLOW_STEPS = [
  { key: 'topic', label: '选题提交', icon: FileText },
  { key: 'production', label: '创作审核', icon: FileText },
  { key: 'shooting', label: '成片制作', icon: Camera },
  { key: 'publishing', label: '发布管理', icon: Send },
];

const PUBLISHING_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-studio-amber-soft text-studio-amber-contrast border-studio-border-soft',
  published: 'bg-studio-success-soft text-studio-success-contrast border-studio-border-soft',
  failed: 'bg-studio-coral-soft text-studio-coral-contrast border-studio-border-soft',
  scheduled: 'bg-studio-primary-soft text-studio-primary-contrast border-studio-border-soft',
};

export default function PublishingDetail() {
  const { id } = useParams<{ id: string }>();
  const currentPublishingIdRef = useRef(id);
  currentPublishingIdRef.current = id;
  const navigate = useNavigate();
  const appStore = useAppStore();
  const addNotification = useAppStore((state) => state.addNotification);
  const authUserId = useAuthStore((state) => state.user?.id);
  const styles = useThemeStyles();
  const compactEditorToolbar = useCompactEditorToolbar();
  const { hasPermission } = usePermission();

  const [data, setData] = useState<PublishingDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const detailRequestSequenceRef = useRef(0);
  const scriptVersionRequestSequenceRef = useRef(0);
  const [editMode, setEditMode] = useState(false);
  const [scriptContent, setScriptContent] = useState('');
  const [pendingLeaveAttempt, setPendingLeaveAttempt] = useState<Pick<RouteNavigationAttempt, 'proceed' | 'stay'> | null>(null);
  const [scriptVersions, setScriptVersions] = useState<WorkflowDocumentVersion[]>([]);
  const [scriptVersionsLoading, setScriptVersionsLoading] = useState(false);
  const [scriptVersionsLoadError, setScriptVersionsLoadError] = useState(false);
  const [archiveSyncPending, setArchiveSyncPending] = useState(false);
  const [archiveSyncRetrying, setArchiveSyncRetrying] = useState(false);
  const archiveSyncRetryInFlightRef = useRef(false);
  const sourceProductionId = data
    ? data.script_content !== null ? data.script_source_production_id : data.production?.id
    : null;
  const sourceVersion = data
    ? data.script_content !== null ? data.script_source_version : data.production?.version
    : null;
  const sourceProduction = data
    ? data.script_content !== null ? data.script_source_production : data.production
    : null;
  const sourceSnapshotHref = productionSourceSnapshotHref(sourceProductionId, sourceVersion);
  const sourceProductionTimestamp = workflowScriptSourceTimestamp(sourceProduction);
  const savedScriptContent = data?.script_content ?? data?.production?.content ?? data?.production?.content_markdown ?? '';
  const hasUnsavedScript = Boolean(data && editMode && scriptContent !== savedScriptContent);

  const loadScriptVersions = useCallback(async (recordId: number, detailRequestId?: number) => {
    const requestId = ++scriptVersionRequestSequenceRef.current;
    const isCurrent = () => requestId === scriptVersionRequestSequenceRef.current
      && Number(currentPublishingIdRef.current) === recordId
      && (detailRequestId === undefined || detailRequestId === detailRequestSequenceRef.current);
    setScriptVersionsLoading(true);
    setScriptVersionsLoadError(false);
    try {
      const versions = await getPublishingScriptVersions(recordId);
      if (!isCurrent()) return null;
      setScriptVersions(versions);
      return versions;
    } catch {
      if (isCurrent()) {
        setScriptVersionsLoadError(true);
        setScriptVersions([]);
      }
      return null;
    } finally {
      if (isCurrent()) setScriptVersionsLoading(false);
    }
  }, []);

  const {
    pendingScriptSaveVerification,
    pendingScriptSaveAccessRevoked,
    hasPendingScriptSaveForCurrentRecord,
    saving,
    verifyPendingScriptSave,
    handleSaveScript,
  } = usePublishingDetailScriptSaveWorkflow({
    authUserId,
    publishingId: id,
    currentPublishingIdRef,
    data,
    setData,
    scriptContent,
    setScriptContent,
    setEditMode,
    setLoading,
    scriptVersionRequestSequenceRef,
    setScriptVersions,
    setScriptVersionsLoadError,
    setArchiveSyncPending,
    addNotification,
  });

  const handleRouteNavigationAttempt = useCallback(({ proceed, stay }: RouteNavigationAttempt) => {
    if (hasPendingScriptSaveForCurrentRecord) {
      if (pendingScriptSaveAccessRevoked && pendingScriptSaveVerification?.status !== 'checking') {
        proceed();
        return;
      }
      appStore.addNotification({
        title: '剧本保存结果待核实',
        message: pendingScriptSaveVerification?.status === 'checking'
          ? '只读核实正在进行，请稍候完成后再离开。'
          : '请先只读核实服务器状态；核实完成前不能离开当前发布记录。',
        type: 'warning',
      });
      stay();
      return;
    }
    if (saving) {
      appStore.addNotification({ title: '剧本保存尚未完成', message: '保存完成前不能离开当前发布记录，请稍候再试。', type: 'warning' });
      stay();
      return;
    }
    if (hasUnsavedScript) {
      setPendingLeaveAttempt({ proceed, stay });
      return;
    }
    proceed();
  }, [appStore, pendingScriptSaveAccessRevoked, pendingScriptSaveVerification?.status, hasPendingScriptSaveForCurrentRecord, hasUnsavedScript, saving]);
  useRouteNavigationGuard(Boolean(saving || hasPendingScriptSaveForCurrentRecord || hasUnsavedScript), handleRouteNavigationAttempt);

  useEffect(() => {
    if (!hasUnsavedScript && !saving && !hasPendingScriptSaveForCurrentRecord) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasPendingScriptSaveForCurrentRecord, hasUnsavedScript, saving]);

  useEffect(() => {
    const requestId = ++detailRequestSequenceRef.current;
    scriptVersionRequestSequenceRef.current += 1;
    const fetchData = async () => {
      setLoading(true);
      setData(null);
      setScriptVersions([]);
      setScriptVersionsLoading(false);
      setScriptVersionsLoadError(false);
      try {
        const result = await getPublishingById(parseInt(id!));
        if (requestId !== detailRequestSequenceRef.current || Number(currentPublishingIdRef.current) !== Number(id)) return;
        setData(result);
        void loadScriptVersions(result.id, requestId);
        setArchiveSyncPending(result.published_archive_script_sync_pending === true);
        // 优先使用本地编辑的剧本，其次使用创作管理的剧本
        const content = result.script_content ?? result.production?.content ?? result.production?.content_markdown ?? '';
        setScriptContent(content);
      } catch (error) {
        if (requestId === detailRequestSequenceRef.current && Number(currentPublishingIdRef.current) === Number(id)) {
          addNotification({ title: '获取数据失败', message: getUserFacingErrorMessage(error, '暂时无法读取发布详情，请稍后重试。'), type: 'error' });
        }
      } finally {
        if (requestId === detailRequestSequenceRef.current && Number(currentPublishingIdRef.current) === Number(id)) setLoading(false);
      }
    };
    void fetchData();
    return () => {
      detailRequestSequenceRef.current += 1;
      scriptVersionRequestSequenceRef.current += 1;
    };
  }, [addNotification, authUserId, id, loadScriptVersions]);

  const handleRetryPublishedArchiveSync = async () => {
    if (!data || archiveSyncRetryInFlightRef.current || saving || editMode || hasPendingScriptSaveForCurrentRecord) return;
    archiveSyncRetryInFlightRef.current = true;
    setArchiveSyncRetrying(true);
    try {
      const result = await syncPublishingPublishedArchive(data.id);
      setArchiveSyncPending(false);
      appStore.addNotification({
        title: result.archiveSync === 'skipped' ? '归档无需更新' : '归档已同步',
        message: result.message,
        type: 'success',
      });
    } catch (error) {
      appStore.addNotification({ title: '归档仍待同步', message: getUserFacingErrorMessage(error, '发布归档暂时无法同步，请稍后重试。'), type: 'warning' });
    } finally {
      archiveSyncRetryInFlightRef.current = false;
      setArchiveSyncRetrying(false);
    }
  };

  const handleCancelEdit = () => {
    if (hasPendingScriptSaveForCurrentRecord) return;
    if (data) {
      const content = data.script_content ?? data.production?.content ?? data.production?.content_markdown ?? '';
      setScriptContent(content);
    }
    setEditMode(false);
  };

  // 判断当前流程步骤
  const getStepStatus = (stepKey: string) => {
    if (!data) return 'pending';
    const stepOrder = ['topic', 'production', 'shooting', 'publishing'];
    const currentIdx = stepOrder.indexOf('publishing'); // 当前在发布阶段
    const stepIdx = stepOrder.indexOf(stepKey);
    if (stepIdx < currentIdx) return 'completed';
    if (stepIdx === currentIdx) return 'current';
    return 'pending';
  };

  if (loading || (data && data.id !== Number(id))) {
    return (
      <PageShell>
        <LoadingState type="inline" text="正在加载发布记录…" className="flex h-64 w-full justify-center" />
      </PageShell>
    );
  }

  if (!data) {
    if (hasPendingScriptSaveForCurrentRecord && pendingScriptSaveVerification) {
      return (
        <PageShell className="space-y-4">
          <div role="alert" className="rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast">
            {pendingScriptSaveVerification.readError || `发布记录「${pendingScriptSaveVerification.title}」的保存结果仍待核实；本机恢复编号和草稿已保留。`}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton
              type="button"
              disabled={saving || pendingScriptSaveVerification.status === 'checking'}
              onClick={() => void verifyPendingScriptSave(pendingScriptSaveVerification)}
              className="min-h-10 px-3 py-2"
            >
              {pendingScriptSaveVerification.status === 'checking' ? '正在核实…' : '只读核实保存状态'}
            </ActionButton>
            {pendingScriptSaveAccessRevoked ? (
              <ActionButton type="button" variant="ghost" onClick={() => navigate('/publishing')} className="min-h-10 justify-start px-0">
                <ChevronLeft className="h-5 w-5" />
                返回发布管理
              </ActionButton>
            ) : null}
          </div>
        </PageShell>
      );
    }
    return (
      <PageShell>
      <div className="flex items-center justify-center h-64">
        <p className={styles.textSecondary}>发布记录不存在</p>
      </div>
      </PageShell>
    );
  }

  const hasLocalEdit = data.script_content !== null && data.script_content !== undefined;
  const displayContent = scriptContent || '<p class="text-studio-text-secondary">暂无剧本内容</p>';

  return (
    <PageShell className="space-y-6">
      {hasPendingScriptSaveForCurrentRecord && pendingScriptSaveVerification ? (
        <div role="alert" className="flex flex-col items-stretch gap-3 rounded-button border border-studio-amber/25 bg-studio-amber/10 px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 sm:flex-1">
            {pendingScriptSaveVerification.readError || `发布记录「${pendingScriptSaveVerification.title}」的剧本保存结果尚未确认；核实期间已暂停编辑、保存和离开。`}
          </p>
          <ActionButton
            type="button"
            className="self-start sm:self-auto"
            disabled={saving || pendingScriptSaveVerification.status === 'checking'}
            onClick={() => void verifyPendingScriptSave(pendingScriptSaveVerification)}
          >
            {pendingScriptSaveVerification.status === 'checking' ? '正在核实…' : '只读核实保存状态'}
          </ActionButton>
        </div>
      ) : null}
      {/* 顶部导航 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ActionButton
          type="button"
          variant="ghost"
          onClick={() => navigate('/publishing')}
          className={`min-h-10 justify-start px-0 ${styles.textSecondary} hover:text-studio-primary-contrast`}
        >
          <ChevronLeft className="w-5 h-5" />
          返回发布管理
        </ActionButton>
        <div className="flex items-center gap-3 self-start sm:self-auto">
          <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs ${
            PUBLISHING_STATUS_COLORS[data.status] || (isKnownWorkflowStatus('publishing', data.status)
              ? PUBLISHING_STATUS_COLORS.pending
              : 'bg-studio-surface-soft text-studio-text-secondary border-studio-border-soft')
          }`}>
            {getWorkflowStatusLabel('publishing', data.status)}
          </span>
        </div>
      </div>

      {/* 标题卡片 */}
      <div className={`${styles.card} p-6`}>
        <PageHeading className={`text-2xl font-bold ${styles.textPrimary} flex items-center gap-2`}>
          <Send className="w-6 h-6 text-studio-primary" />
          {data.topic_title}
        </PageHeading>
        <p className={`${styles.textSecondary} mt-1`}>发布管理详情 · 关联选题 #{data.topic_id}</p>
        <p className={`mt-1 text-xs ${styles.textSecondary}`}>
          {workflowScriptSourceLabel(data.script_content, data.script_source_version, data.production?.version)}
          {sourceProduction && (
            <span>
              {sourceProductionTimestamp === null ? ' · 创作版本时间未记录' : ` · 创作版本时间 ${formatBeijingTime(sourceProductionTimestamp, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`}
            </span>
          )}
        </p>
      </div>

      {archiveSyncPending && (
        <section
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-xl border border-studio-border-soft bg-studio-amber-soft px-4 py-3 text-sm text-studio-amber-contrast sm:flex-row sm:items-center sm:justify-between"
        >
          <p>发布剧本已保存，但发布归档尚未更新。重试只会同步已保存内容，不会再次写入发布记录。</p>
          {data.can_sync_published_archive ? (
            <button
              type="button"
              onClick={() => void handleRetryPublishedArchiveSync()}
              disabled={archiveSyncRetrying || saving || editMode}
              className="xmt-btn xmt-btn-warning min-h-10 shrink-0 px-3 py-2 text-xs disabled:opacity-50"
            >
              {archiveSyncRetrying ? '同步中...' : editMode ? '先保存或取消编辑' : '重试同步归档'}
            </button>
          ) : (
            <p className="text-xs text-studio-text-secondary">请联系有发布管理权限的成员重试归档同步。</p>
          )}
        </section>
      )}

      {/* 流程进度条 */}
      <div className={`${styles.card} p-6`}>
        <h2 className={`text-lg font-semibold ${styles.textPrimary} mb-4`}>选题流转进度</h2>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-2">
          {WORKFLOW_STEPS.map((step, index) => {
            const status = getStepStatus(step.key);
            const Icon = step.icon;
            return (
              <div key={step.key} className="flex min-w-0 items-center sm:flex-1">
                <div className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 sm:px-3 ${
                  status === 'completed' ? 'bg-studio-success/10 border border-studio-success/30' :
                  status === 'current' ? 'bg-studio-primary/10 border border-studio-primary/30 ring-2 ring-studio-primary/20' :
                  `${styles.bgTertiary} border ${styles.border}`
                }`}>
                  <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                    status === 'completed' ? 'bg-studio-success-soft text-studio-success-contrast' :
                    status === 'current' ? 'bg-studio-primary-button text-white' :
                    'bg-studio-surface-soft text-studio-text-muted'
                  }`}>
                    {status === 'completed' ? <CheckCircle className="w-3.5 h-3.5" /> : <Icon className="w-3.5 h-3.5" />}
                  </div>
                  <span className={`min-w-0 break-words text-xs font-medium leading-4 ${
                    status === 'current' ? 'text-studio-primary-contrast' :
                    status === 'completed' ? styles.textPrimary :
                    styles.textSecondary
                  }`}>
                    {step.label}
                  </span>
                </div>
                {index < WORKFLOW_STEPS.length - 1 && (
                  <ArrowRight className={`mx-1 hidden h-4 w-4 flex-shrink-0 sm:block ${
                    getStepStatus(WORKFLOW_STEPS[index + 1].key) !== 'pending' ? 'text-studio-success' : styles.textMuted
                  }`} />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 详细信息网格 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 选题信息 */}
        <div className={`${styles.card} p-6`}>
          <h2 className={`text-lg font-semibold ${styles.textPrimary} mb-4 flex items-center gap-2`}>
            <FileText className="w-5 h-5 text-studio-primary" />
            选题信息
          </h2>
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>平台</span>
              <span className={`text-sm ${styles.textPrimary}`}>{getPlatformLabel(data.topic_platform) || '-'}</span>
            </div>
            <div className="flex items-start gap-3">
              <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>截止日期</span>
              <span className={`text-sm ${styles.textPrimary}`}>{data.topic_deadline || '-'}</span>
            </div>
            {data.topic_description && (
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>描述</span>
                <span className={`text-sm ${styles.textSecondary}`}>{data.topic_description}</span>
              </div>
            )}
          </div>
        </div>

        {/* 发布信息 */}
        <div className={`${styles.card} p-6`}>
          <h2 className={`text-lg font-semibold ${styles.textPrimary} mb-4 flex items-center gap-2`}>
            <Send className="w-5 h-5 text-studio-success" />
            发布信息
          </h2>
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>平台</span>
              <span className={`text-sm ${styles.textPrimary}`}>{getPlatformLabel(data.platform) || '-'}</span>
            </div>
            <div className="flex items-start gap-3">
              <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>发布时间</span>
              <span className={`text-sm ${styles.textPrimary}`}>{data.publish_time ? formatBeijingDate(data.publish_time) : '-'}</span>
            </div>
            <div className="flex items-start gap-3">
              <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>发布链接</span>
              {data.url ? (
                <a href={data.url} target="_blank" rel="noopener noreferrer" className="text-sm text-studio-primary hover:text-studio-primary flex items-center gap-1">
                  查看 <ExternalLink className="w-3 h-3" />
                </a>
              ) : <span className={`text-sm ${styles.textPrimary}`}>-</span>}
            </div>
            <div className="flex items-start gap-3">
              <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>操作人</span>
              <span className={`text-sm ${styles.textPrimary}`}>{data.operator_name || '-'}</span>
            </div>
          </div>
        </div>

        {/* 成片制作信息 */}
        <div className={`${styles.card} p-6`}>
          <h2 className={`text-lg font-semibold ${styles.textPrimary} mb-4 flex items-center gap-2`}>
            <Camera className="w-5 h-5 text-studio-violet" />
            成片制作
          </h2>
          {data.shooting ? (
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>状态</span>
                <span className={`text-sm ${styles.textPrimary}`}>{getWorkflowStatusLabel('shooting', data.shooting.status)}</span>
              </div>
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>计划日期</span>
                <span className={`text-sm ${styles.textPrimary}`}>{data.shooting.plan_date ? formatBeijingDate(data.shooting.plan_date) : '-'}</span>
              </div>
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>地点</span>
                <span className={`text-sm ${styles.textPrimary}`}>{data.shooting.location || '-'}</span>
              </div>
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>设备</span>
                <span className={`text-sm ${styles.textPrimary}`}>{data.shooting.equipment || '-'}</span>
              </div>
            </div>
          ) : (
            <p className={`text-sm ${styles.textSecondary}`}>暂无成片制作记录</p>
          )}
        </div>

        {/* 创作信息 */}
        <div className={`${styles.card} p-6`}>
          <h2 className={`text-lg font-semibold ${styles.textPrimary} mb-4 flex items-center gap-2`}>
            <FileText className="w-5 h-5 text-studio-amber" />
            创作审核
          </h2>
          {data.production ? (
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-24 shrink-0 pt-0.5`}>当前创作版本</span>
                <span className={`text-sm ${styles.textPrimary}`}>{data.production.version || '-'}</span>
              </div>
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>状态</span>
                <span className="text-sm text-studio-success-contrast">已通过</span>
              </div>
              <div className="flex items-start gap-3">
                <span className={`text-xs ${styles.textSecondary} w-16 shrink-0 pt-0.5`}>操作人</span>
                <span className={`text-sm ${styles.textPrimary}`}>{data.production.operator_name || '-'}</span>
              </div>
              {!editMode && hasPermission('production:view') && sourceSnapshotHref && sourceProductionId && sourceVersion && (
                <button
                  type="button"
                  onClick={() => navigate(sourceSnapshotHref, { state: { mobileReturnTo: `/publishing/${data.id}` } })}
                  className="xmt-btn xmt-btn-secondary min-h-10 px-3 py-2 text-xs"
                >
                  查看引用创作版本 {sourceVersion}
                </button>
              )}
              {hasLocalEdit && (
                <div className="mt-2 px-3 py-2 bg-studio-primary/10 border border-studio-primary/30 rounded-lg">
                  <p className="text-xs text-studio-primary">📝 已有本地编辑版本（不回写创作管理）</p>
                </div>
              )}
            </div>
          ) : (
            <p className={`text-sm ${styles.textSecondary}`}>暂无创作记录</p>
          )}
        </div>
      </div>

      {/* 剧本内容区域 */}
      <div className={`${styles.card} overflow-hidden`}>
        <div className={`flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 ${styles.border}`}>
          <h2 className={`flex min-w-0 items-center gap-2 text-base font-semibold sm:text-lg ${styles.textPrimary}`}>
            <FileText className="w-5 h-5 text-studio-primary" />
            剧本内容
            {hasLocalEdit && (
              <span className="rounded-full bg-studio-primary-soft px-2 py-0.5 text-xs text-studio-primary-contrast">本地编辑版</span>
            )}
          </h2>
          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {editMode ? (
              <>
                <button
                  onClick={handleCancelEdit}
                  disabled={saving || hasPendingScriptSaveForCurrentRecord}
                  className={`min-h-10 px-3 py-2 text-sm rounded-lg sm:px-4 ${styles.buttonSecondary} transition-colors`}
                >
                  取消
                </button>
                <button
                  onClick={() => void handleSaveScript()}
                  disabled={saving || hasPendingScriptSaveForCurrentRecord}
                  className="xmt-btn xmt-btn-primary min-h-10 px-3 py-2 text-sm disabled:opacity-50 sm:px-4"
                >
                  <Save className="w-4 h-4" />
                  {saving ? '保存中...' : '保存'}
                </button>
                {hasPermission('workflow:publishing') && (
                  <>
                    <ActionButton type="button" onClick={() => void handleSaveScript('minor')} disabled={saving || hasPendingScriptSaveForCurrentRecord} className="min-h-10 px-3 py-2 text-xs">小版本保存</ActionButton>
                    <ActionButton type="button" variant="primary" onClick={() => void handleSaveScript('major')} disabled={saving || hasPendingScriptSaveForCurrentRecord} className="min-h-10 px-3 py-2 text-xs">大版本保存</ActionButton>
                  </>
                )}
              </>
            ) : (
              <button
                onClick={() => setEditMode(true)}
                disabled={hasPendingScriptSaveForCurrentRecord}
                className="xmt-btn xmt-btn-primary min-h-10 px-3 py-2 text-sm sm:px-4"
              >
                <FileText className="w-4 h-4" />
                编辑剧本
              </button>
            )}
          </div>
        </div>

        <div className="p-0">
          {editMode ? (
            <div className="min-h-[calc(100vh-22rem)] overflow-hidden bg-[var(--editor-bg)]">
              <Suspense fallback={<LoadingState type="section" text="正在准备剧本编辑器…" className="min-h-[calc(100vh-22rem)]" />}>
                <ContentEditor
                  writingGoalKey={`publishing:${id}`}
                  ariaLabel="发布剧本正文"
                  value={scriptContent}
                  onChange={setScriptContent}
                  readOnly={hasPendingScriptSaveForCurrentRecord}
                  onSave={() => handleSaveScript()}
                  mode="rich"
                  immersive
                  toolbarVariant={compactEditorToolbar ? 'basic' : 'full'}
                />
              </Suspense>
            </div>
          ) : (
            <div className="p-6">
              <div
                className={`editor-content-preview tiptap max-w-none ${styles.textPrimary} leading-relaxed prose ${styles.isDark ? 'prose-invert' : ''}`}
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(normalizeLegacyEditorHtmlTheme(displayContent)) }}
              />
              {!scriptContent && (
                <div className={`text-center py-8 ${styles.textSecondary}`}>
                  <FileText className="w-12 h-12 mx-auto mb-3 opacity-30" />
                  <p>暂无剧本内容</p>
                  <p className="text-xs mt-1">点击"编辑剧本"按钮添加内容</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 提示信息 */}
        <div className={`border-t px-4 py-3 sm:px-6 ${styles.border} ${styles.bgTertiary}`}>
          <p className={`text-xs ${styles.textSecondary}`}>
            💡 此处编辑的剧本内容仅在发布管理及后续资源库存档的成片批注中生效，不会同步到创作管理模块。
          </p>
        </div>
      </div>

      <section aria-label="发布剧本版本历史" className="rounded-2xl border border-studio-border-soft bg-studio-surface-soft/40 p-4 sm:p-6">
        <div>
          <h3 className="text-sm font-semibold text-studio-text-primary">版本历史</h3>
          <p className="mt-1 text-xs text-studio-text-secondary">普通保存会更新当前稿；仅小版本和大版本操作会留档。</p>
        </div>
        {scriptVersionsLoadError ? (
          <div role="alert" data-testid="publishing-script-history-error" className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-studio-danger/30 bg-studio-danger/10 p-3 text-sm text-studio-coral-contrast">
            <span>版本历史读取失败，列表可能不完整；已保存的剧本仍可正常使用，请重试读取。</span>
            <ActionButton type="button" disabled={scriptVersionsLoading || saving} onClick={() => data && void loadScriptVersions(data.id)} className="px-3 py-2">重新加载版本历史</ActionButton>
          </div>
        ) : scriptVersionsLoading ? (
          <p role="status" className="mt-3 text-sm text-studio-text-secondary">正在加载版本历史…</p>
        ) : scriptVersions.length > 0 ? (
          <ol className="mt-3 grid gap-2 md:grid-cols-2">
            {scriptVersions.map((version) => (
              <li key={version.id} className="rounded-xl border border-studio-border-soft bg-studio-surface-soft/60 p-3">
                <p className="text-sm font-medium text-studio-text-primary">{version.is_baseline ? '历史原稿（时间未记录）' : `${version.version} · ${version.change_type === 'major' ? '大版本' : '小版本'}`}</p>
                <p className="mt-1 text-xs text-studio-text-secondary">{version.is_baseline ? '旧内容未记录操作人和时间' : `${version.operator_name || '系统记录'} · ${version.created_at || '时间未记录'}`}</p>
                {hasPermission('production:view') && productionSourceSnapshotHref(version.source_production_id, version.source_production_version) ? (
                  <ActionButton
                    type="button"
                    variant="ghost"
                    disabled={editMode || saving}
                    onClick={() => navigate(productionSourceSnapshotHref(version.source_production_id, version.source_production_version)!, { state: { mobileReturnTo: `/publishing/${data.id}` } })}
                    className="mt-2 min-h-10 justify-start px-2 text-xs font-medium text-studio-cyan-contrast hover:bg-studio-surface-soft focus-visible:ring-2 focus-visible:ring-studio-focus-ring"
                  >
                    来源创作稿：{version.source_production_version} · 查看
                  </ActionButton>
                ) : (
                  <p className="mt-2 text-xs text-studio-text-secondary">该版本的创作来源未记录</p>
                )}
                <details className="mt-2">
                  <summary className="min-h-10 cursor-pointer py-1 text-xs font-medium text-studio-primary-contrast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-focus-ring">查看此版本正文</summary>
                  <div className="editor-content-preview tiptap mt-2 max-h-80 overflow-auto rounded-lg border border-studio-border-soft bg-studio-surface-soft p-4 text-sm leading-relaxed text-studio-text-primary" dangerouslySetInnerHTML={{ __html: sanitizeHtml(normalizeLegacyEditorHtmlTheme(version.content)) }} />
                </details>
              </li>
            ))}
          </ol>
        ) : <p className="mt-3 rounded-xl border border-studio-border-soft bg-studio-surface-soft/50 p-3 text-xs text-studio-text-secondary">暂无已保存版本</p>}
      </section>

      {/* 流转历史 */}
      {data.topicHistory && data.topicHistory.length > 0 && (
        <div className={`${styles.card} p-6`}>
          <h2 className={`text-lg font-semibold ${styles.textPrimary} mb-4 flex items-center gap-2`}>
            <Clock className="w-5 h-5 text-studio-text-muted" />
            选题流转记录
          </h2>
          <div className="space-y-0">
            {data.topicHistory.map((h, i) => (
              <div key={i} className="flex gap-4">
                <div className="flex flex-col items-center">
                  <div className={`w-3 h-3 rounded-full ${i === 0 ? 'bg-studio-primary' : 'bg-studio-surface-soft'} mt-1.5`} />
                  {i < data.topicHistory.length - 1 && <div className={`w-px flex-1 ${styles.border} my-1`} />}
                </div>
                <div className="pb-4 flex-1">
                  <p className={`text-sm font-medium ${styles.textPrimary}`}>{h.comment || h.action}</p>
                  <div className={`flex items-center gap-2 text-xs ${styles.textSecondary} mt-1`}>
                    <span>{h.operator_name}</span>
                    <span>{formatBeijingTime(h.created_at)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <ConfirmModal
        open={pendingLeaveAttempt !== null}
        title="剧本还有未保存的修改"
        description="离开后当前未保存的剧本修改可能无法恢复。"
        confirmText="放弃修改并离开"
        cancelText="继续编辑"
        variant="warning"
        onCancel={() => {
          pendingLeaveAttempt?.stay();
          setPendingLeaveAttempt(null);
        }}
        onConfirm={() => {
          const attempt = pendingLeaveAttempt;
          setPendingLeaveAttempt(null);
          attempt?.proceed();
        }}
      />
    </PageShell>
  );
}
