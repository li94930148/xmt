import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, X } from 'lucide-react';
import type { Inspiration, InspirationComment } from '../api/inspirations';
import ActionButton from '../components/studio/ActionButton';
import LoadingState from '../components/common/LoadingState';
import { useThemeStyles } from '../hooks/useThemeStyles';
import { formatBeijingTime } from '../lib/utils';
import { inspirationCategoryClassNames } from './inspirationCategories';

interface InspirationCreationDialogProps {
  open: boolean;
  dialogRef: RefObject<HTMLDivElement>;
  titleId: string;
  formData: { title: string; description: string; category: string };
  categories: ReadonlyArray<{ value: string; label: string }>;
  storageError: string | null;
  recoveryPending: boolean;
  recoveryUncertain: boolean;
  verificationInFlight: boolean;
  creating: boolean;
  onClose: () => void;
  onFieldChange: (field: 'title' | 'description' | 'category', value: string) => void;
  onSubmit: () => void;
  onVerify: () => void;
}

export function InspirationCreationDialog({
  open,
  dialogRef,
  titleId,
  formData,
  categories,
  storageError,
  recoveryPending,
  recoveryUncertain,
  verificationInFlight,
  creating,
  onClose,
  onFieldChange,
  onSubmit,
  onVerify,
}: InspirationCreationDialogProps) {
  const styles = useThemeStyles();
  if (!open) return null;

  return createPortal((
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={`fixed inset-0 ${styles.overlay} flex items-center justify-center z-modal p-4`}
    >
      <div className={`${styles.modal} p-6 w-full max-w-md mx-4`}>
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-studio-primary" />
            <h2 id={titleId} className={`text-lg font-bold ${styles.textPrimary}`}>提交灵感</h2>
          </div>
          <button
            type="button"
            aria-label="关闭提交灵感弹窗"
            onClick={onClose}
            disabled={recoveryPending}
            className={`xmt-btn xmt-btn-ghost h-10 w-10 min-h-10 min-w-10 shrink-0 !p-0 ${styles.textMuted}`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4">
          {storageError ? (
            <div role="alert" className="rounded-lg border border-studio-amber/25 bg-studio-amber/10 px-3 py-2 text-sm text-studio-amber-contrast">
              {storageError}
            </div>
          ) : null}
          {recoveryPending ? (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-amber/30 bg-studio-amber-soft px-3 py-2 text-xs text-studio-amber-contrast">
              <span>
                {creating || verificationInFlight
                  ? '正在确认上次提交…'
                  : recoveryUncertain
                    ? '上次创建结果待确认；再次提交已暂停。'
                    : '服务器尚未找到该记录；可以安全重试上次创建。'}
              </span>
              {recoveryUncertain ? (
                <ActionButton
                  type="button"
                  variant="ghost"
                  className="min-h-10 px-2 text-xs"
                  aria-label="只读核实上次灵感创建状态"
                  disabled={verificationInFlight || creating}
                  onClick={onVerify}
                >
                  {verificationInFlight ? '核实中…' : '只读核实'}
                </ActionButton>
              ) : null}
            </div>
          ) : null}
          <div>
            <label htmlFor="inspiration-title" className={`block ${styles.textSecondary} text-sm font-medium mb-1.5`}>标题 *</label>
            <input
              id="inspiration-title"
              name="title"
              data-modal-autofocus=""
              type="text"
              value={formData.title}
              disabled={recoveryPending}
              onChange={(event) => onFieldChange('title', event.target.value)}
              className={`w-full px-4 py-2.5 ${styles.input} text-sm`}
              placeholder="你的灵感是什么？"
            />
          </div>
          <div>
            <label htmlFor="inspiration-description" className={`block ${styles.textSecondary} text-sm font-medium mb-1.5`}>描述</label>
            <textarea
              id="inspiration-description"
              name="description"
              value={formData.description}
              disabled={recoveryPending}
              onChange={(event) => onFieldChange('description', event.target.value)}
              className={`w-full px-4 py-2.5 ${styles.input} text-sm resize-none`}
              rows={4}
              placeholder="补充更多想法、场景、切入角度"
            />
          </div>
          <div>
            <label htmlFor="inspiration-category" className={`block ${styles.textSecondary} text-sm font-medium mb-1.5`}>分类</label>
            <select
              id="inspiration-category"
              name="category"
              value={formData.category}
              disabled={recoveryPending}
              onChange={(event) => onFieldChange('category', event.target.value)}
              className={`w-full px-4 py-2.5 ${styles.input} text-sm`}
            >
              {categories
                .filter((item) => item.value)
                .map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
            </select>
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={recoveryPending}
              className={`flex-1 px-4 py-2.5 ${styles.buttonSecondary} rounded-xl text-sm`}
            >
              取消
            </button>
            <button
              onClick={onSubmit}
              disabled={creating || recoveryUncertain || verificationInFlight}
              aria-busy={creating || verificationInFlight}
              className={`flex-1 px-4 py-2.5 ${styles.buttonPrimary} rounded-xl text-sm`}
            >
              {creating ? '提交中…' : recoveryPending ? '安全重试' : '提交'}
            </button>
          </div>
        </div>
      </div>
    </div>
  ), document.body);
}

type InspirationDetailState = {
  inspiration: Inspiration;
  comments: InspirationComment[];
} | null;

interface InspirationDetailDialogProps {
  open: boolean;
  dialogRef: RefObject<HTMLDivElement>;
  titleId: string;
  loading: boolean;
  detail: InspirationDetailState;
  selectedId: number | null;
  commentText: string;
  commentSubmitting: boolean;
  commentUncertain: boolean;
  recoveryStorageWarning: boolean;
  commentVerifying: boolean;
  onClose: () => void;
  onNavigateToTopic: (topicId: number) => void;
  onCommentTextChange: (value: string) => void;
  onCommentSubmit: () => void;
  onVerifyComment: (inspirationId: number) => void;
}

export function InspirationDetailDialog({
  open,
  dialogRef,
  titleId,
  loading,
  detail,
  selectedId,
  commentText,
  commentSubmitting,
  commentUncertain,
  recoveryStorageWarning,
  commentVerifying,
  onClose,
  onNavigateToTopic,
  onCommentTextChange,
  onCommentSubmit,
  onVerifyComment,
}: InspirationDetailDialogProps) {
  const styles = useThemeStyles();
  if (!open) return null;

  return createPortal((
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={`fixed inset-0 ${styles.overlay} flex items-center justify-center z-modal p-4`}
    >
      <div className={`${styles.modal} w-full max-w-4xl h-[82vh] flex flex-col overflow-hidden`}>
        <div className={`px-6 py-4 border-b ${styles.border} flex items-center justify-between gap-4 shrink-0`}>
          <div className="min-w-0">
            <p className={`text-xs uppercase tracking-[0.24em] ${styles.textMuted}`}>灵感详情</p>
            <h2 id={titleId} className={`text-lg font-semibold ${styles.textPrimary} truncate mt-1`}>
              {detail?.inspiration.title || '加载中...'}
            </h2>
          </div>
          <button
            type="button"
            data-modal-autofocus=""
            aria-label="关闭灵感详情"
            onClick={onClose}
            className={`xmt-btn xmt-btn-ghost h-10 w-10 shrink-0 !p-0 ${styles.hoverBg}`}
          >
            <X className={`w-5 h-5 ${styles.textSecondary}`} />
          </button>
        </div>

        {loading ? (
          <LoadingState type="inline" text="正在加载灵感详情…" className="flex flex-1 items-center justify-center" />
        ) : detail ? (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto">
              <div className={`px-6 py-5 border-b ${styles.border}`}>
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  {detail.inspiration.category ? (
                    <span
                      className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                        inspirationCategoryClassNames[detail.inspiration.category] || inspirationCategoryClassNames.其他
                      }`}
                    >
                      {detail.inspiration.category}
                    </span>
                  ) : null}
                  <span className={`text-xs ${styles.textMuted}`}>
                    提交者 {detail.inspiration.creator_name || '匿名'}
                  </span>
                  <span className={`text-xs ${styles.textMuted}`}>
                    更新于 {formatBeijingTime(detail.inspiration.updated_at)}
                  </span>
                </div>
                <div className={`text-sm leading-7 whitespace-pre-wrap ${styles.textPrimary}`}>
                  {detail.inspiration.description?.trim() || '这条灵感还没有补充详细描述。'}
                </div>
                {detail.inspiration.topic_id ? (
                  <ActionButton
                    type="button"
                    variant="ghost"
                    className="mt-4 min-h-11"
                    onClick={() => onNavigateToTopic(detail.inspiration.topic_id!)}
                  >
                    查看关联选题
                  </ActionButton>
                ) : null}
              </div>

              <div className={`px-6 py-4 border-b ${styles.border}`}>
                <p className={`text-sm font-medium ${styles.textPrimary}`}>讨论区</p>
                <p className={`text-xs ${styles.textMuted} mt-1`}>
                  共 {detail.comments.length} 条评论
                </p>
              </div>

              <div className="px-6 py-4 space-y-3">
                {detail.comments.length === 0 ? (
                  <div className={`rounded-2xl border border-dashed ${styles.border} px-4 py-8 text-center ${styles.textMuted}`}>
                    还没有人留言，你可以先说说自己的想法。
                  </div>
                ) : (
                  detail.comments.map((comment, index) => (
                    <div key={comment.id} className={`rounded-2xl ${styles.bgTertiary} px-4 py-3`}>
                      <div className="flex items-center justify-between gap-3 mb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`text-xs font-semibold ${styles.textPrimary}`}>#{index + 1}</span>
                          <span className={`text-sm font-medium ${styles.textPrimary}`}>
                            {comment.creator_name || '匿名'}
                          </span>
                        </div>
                        <span className={`text-xs ${styles.textMuted}`}>
                          {formatBeijingTime(comment.created_at)}
                        </span>
                      </div>
                      <p className={`text-sm leading-6 whitespace-pre-wrap ${styles.textSecondary}`}>
                        {comment.content}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

            {selectedId !== null ? (
              <div className={`px-6 py-4 border-t ${styles.border} shrink-0`}>
                <div className="flex flex-col gap-3">
                  {recoveryStorageWarning && !commentUncertain && commentText.trim() ? (
                    <div role="alert" className="rounded-lg border border-studio-amber/30 bg-studio-amber-soft px-3 py-2 text-xs text-studio-amber-contrast">
                      评论尚未发送。浏览器没有保存恢复信息；草稿只保留在当前页面。离开前请复制，或恢复浏览器存储后重试。
                    </div>
                  ) : null}
                  {commentUncertain ? (
                    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-amber/30 bg-studio-amber-soft px-3 py-2 text-xs text-studio-amber-contrast">
                      <span>{recoveryStorageWarning
                        ? '评论结果待确认；恢复编号无法确认仍保存在浏览器中。请勿刷新或关闭当前页面，只读核实前已暂停再次发表评论。'
                        : '评论结果待确认；再次发表评论已暂停。'}</span>
                      <ActionButton
                        type="button"
                        variant="ghost"
                        className="min-h-10 px-2 text-xs"
                        aria-label={`只读核实评论状态：${detail.inspiration.title}`}
                        disabled={commentVerifying}
                        onClick={() => onVerifyComment(selectedId)}
                      >
                        {commentVerifying ? '核实中…' : '只读核实'}
                      </ActionButton>
                    </div>
                  ) : null}
                  <textarea
                    value={commentText}
                    onChange={(event) => onCommentTextChange(event.target.value)}
                    disabled={commentSubmitting || commentUncertain || commentVerifying}
                    name="comment"
                    className={`w-full px-4 py-3 ${styles.input} text-sm resize-none`}
                    rows={3}
                    placeholder="写下你的想法，补充角度、风险点、延展方向..."
                  />
                  <div className="flex justify-end">
                    <button
                      onClick={onCommentSubmit}
                      aria-busy={commentSubmitting || commentVerifying}
                      disabled={commentSubmitting || commentUncertain || commentVerifying || !commentText.trim()}
                      className={`px-4 py-2 rounded-lg text-sm ${styles.buttonPrimary} disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      {commentSubmitting ? '发送中...' : '发表评论'}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  ), document.body);
}
