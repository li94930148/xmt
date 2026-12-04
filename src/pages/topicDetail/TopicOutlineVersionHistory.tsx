import { lazy, Suspense } from 'react';
import type { WorkflowDocumentVersion } from '@/api/workflow';
import DeferredContent from '@/components/common/DeferredContent';
import LoadingState from '@/components/common/LoadingState';
import { ActionButton } from '@/components/studio';
import { useThemeStyles } from '@/hooks/useThemeStyles';

const SanitizedTopicHtml = lazy(() => import('@/components/topic/SanitizedTopicHtml'));

type TopicOutlineVersionHistoryProps = {
  versions: WorkflowDocumentVersion[];
  loadState: 'loading' | 'ready' | 'error';
  requestedVersion: string;
  canCreateVersion: boolean;
  createVersionDisabled: boolean;
  editorPreparing: boolean;
  onCreateVersion: (kind: 'minor' | 'major') => void;
  onReload: () => void;
  requestedVersionCardRef: (node: HTMLLIElement | null) => void;
};

export default function TopicOutlineVersionHistory({
  versions,
  loadState,
  requestedVersion,
  canCreateVersion,
  createVersionDisabled,
  editorPreparing,
  onCreateVersion,
  onReload,
  requestedVersionCardRef,
}: TopicOutlineVersionHistoryProps) {
  const styles = useThemeStyles();
  const requestedVersionEntry = versions.find((version) => (
    !version.is_baseline && version.version === requestedVersion
  ));
  const requestedVersionUnavailable = Boolean(requestedVersion)
    && (loadState === 'error' || (loadState === 'ready' && !requestedVersionEntry));

  return (
    <section aria-label="大纲版本历史" className="mt-4 rounded-xl border border-studio-border-soft bg-studio-surface-soft/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-studio-text-primary">版本历史</h3>
          <p className="mt-1 text-xs text-studio-text-muted">普通保存会更新当前稿；仅小版本和大版本操作会留档。</p>
        </div>
        {canCreateVersion && (
          <div className="flex flex-wrap gap-2">
            <ActionButton type="button" disabled={createVersionDisabled} onClick={() => onCreateVersion('minor')}>小版本保存</ActionButton>
            <ActionButton type="button" variant="primary" disabled={createVersionDisabled} onClick={() => onCreateVersion('major')}>大版本保存</ActionButton>
          </div>
        )}
      </div>
      {editorPreparing ? (
        <p role="status" className="mt-2 text-xs text-studio-text-muted">编辑器正在准备，准备完成后即可保存。</p>
      ) : null}
      {requestedVersion ? (
        <p
          role={requestedVersionUnavailable ? 'alert' : 'status'}
          className={`mt-3 rounded-lg px-3 py-2 text-sm ${requestedVersionUnavailable ? 'bg-studio-amber-soft text-studio-amber-contrast' : 'bg-studio-cyan-soft text-studio-cyan-contrast'}`}
        >
          {loadState === 'loading'
            ? `正在读取来源大纲版本 ${requestedVersion}…`
            : loadState === 'error'
              ? `来源大纲版本 ${requestedVersion} 读取失败；不会用当前大纲替代。`
              : requestedVersionEntry
                ? `正在查看创作初稿引用的大纲版本 ${requestedVersion}。`
                : `来源大纲版本 ${requestedVersion} 当前无法定位；没有回退到最新大纲。`}
        </p>
      ) : null}
      {!requestedVersion && loadState === 'loading' ? (
        <p role="status" className="mt-3 text-xs text-studio-text-muted">正在读取大纲版本历史…</p>
      ) : null}
      {!requestedVersion && loadState === 'error' ? (
        <p role="alert" className="mt-3 rounded-lg bg-studio-amber-soft px-3 py-2 text-sm text-studio-amber-contrast">
          大纲版本历史读取失败，请重新加载。
        </p>
      ) : null}
      {loadState === 'error' ? (
        <button type="button" onClick={onReload} className="xmt-btn-secondary mt-2 min-h-10 px-3 text-xs">
          重新加载大纲历史
        </button>
      ) : null}
      {versions.length > 0 ? (
        <ol className="mt-3 space-y-2">
          {versions.map((version) => {
            const isRequestedVersion = !version.is_baseline && version.version === requestedVersion;
            return (
              <li
                key={version.id}
                ref={isRequestedVersion ? requestedVersionCardRef : undefined}
                className={`rounded-lg border border-studio-border-soft bg-studio-surface-soft px-3 py-2 text-xs ${isRequestedVersion ? 'ring-2 ring-studio-focus-ring' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-studio-text-primary">{version.is_baseline ? '历史原稿（时间未记录）' : `${version.version} · ${version.change_type === 'major' ? '大版本' : '小版本'}`}</span>
                  <span className="text-studio-text-muted">{version.is_baseline ? '旧内容未记录操作人和时间' : `${version.operator_name || '系统记录'} · ${version.created_at || '时间未记录'}`}</span>
                </div>
                <details className="mt-2" open={isRequestedVersion}>
                  <summary className="min-h-10 cursor-pointer py-1 font-medium text-studio-primary-contrast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-focus-ring">查看此版本正文</summary>
                  <DeferredContent
                    fallback={(
                      <div role="status" aria-live="polite" className={`editor-content-preview tiptap mt-2 min-h-16 max-h-80 overflow-auto rounded-lg border border-studio-border-soft ${styles.bgTertiary} p-4 leading-relaxed ${styles.textMuted}`}>
                        正在准备此版本正文…
                      </div>
                    )}
                  >
                    <Suspense fallback={<LoadingState type="inline" text="正在加载版本正文…" />}>
                      <SanitizedTopicHtml
                        html={version.content}
                        className={`editor-content-preview tiptap mt-2 max-h-80 overflow-auto rounded-lg border border-studio-border-soft ${styles.bgTertiary} p-4 leading-relaxed ${styles.textPrimary}`}
                      />
                    </Suspense>
                  </DeferredContent>
                </details>
              </li>
            );
          })}
        </ol>
      ) : loadState === 'ready' ? <p className="mt-3 text-xs text-studio-text-muted">暂无已保存版本</p> : null}
    </section>
  );
}
