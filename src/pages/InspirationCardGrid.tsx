import ActionButton from '../components/studio/ActionButton';
import { ArrowRight, MessageCircle, ThumbsUp, Trash2 } from 'lucide-react';
import type { Inspiration } from '../api/inspirations';
import { formatBeijingTime } from '../lib/utils';
import { inspirationCategoryClassNames } from './inspirationCategories';
import type { useThemeStyles } from '../hooks/useThemeStyles';

type InspirationCardGridProps = {
  inspirations: Inspiration[];
  styles: ReturnType<typeof useThemeStyles>;
  newItemIds: ReadonlySet<number>;
  recentCommentIds: ReadonlySet<number>;
  votePendingIds: ReadonlySet<number>;
  voteVerificationIds: ReadonlySet<number>;
  voteAnimatingIds: ReadonlySet<number>;
  voteRetryIds: ReadonlySet<number>;
  promotingIds: ReadonlySet<number>;
  promotionVerificationIds: ReadonlySet<number>;
  deletingIds: ReadonlySet<number>;
  deleteVerificationIds: ReadonlySet<number>;
  deleteVerifyingIds: ReadonlySet<number>;
  canPromoteInspiration: boolean;
  canDeleteAnyInspiration: boolean;
  currentUserId?: number;
  promotionRecoveryReady: boolean;
  promotionRecoveryStorageBlocked: boolean;
  similarTopicReview: { inspirationId: number } | null;
  openDetail: (id: number) => void;
  handleVote: (id: number) => void;
  handlePromote: (id: number) => void;
  navigateToTopic: (id: number) => void;
  setPendingDeleteId: (id: number) => void;
  verifyVoteState: (id: number) => void;
  verifyInspirationDelete: (id: number) => void;
  verifyPromotionState: (id: number) => void;
};

export function InspirationCardGrid({
  inspirations,
  styles,
  newItemIds,
  recentCommentIds,
  votePendingIds,
  voteVerificationIds,
  voteAnimatingIds,
  voteRetryIds,
  promotingIds,
  promotionVerificationIds,
  deletingIds,
  deleteVerificationIds,
  deleteVerifyingIds,
  canPromoteInspiration,
  canDeleteAnyInspiration,
  currentUserId,
  promotionRecoveryReady,
  promotionRecoveryStorageBlocked,
  similarTopicReview,
  openDetail,
  handleVote,
  handlePromote,
  navigateToTopic,
  setPendingDeleteId,
  verifyVoteState,
  verifyInspirationDelete,
  verifyPromotionState,
}: InspirationCardGridProps) {
  return (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {inspirations.map((inspiration) => {
            const isPromoted = inspiration.status === 'promoted';

            return (
              <article
                key={inspiration.id}
                className={`${styles.card} p-5 text-left hover:border-studio-primary/30 hover:-translate-y-0.5 transition-all duration-200 group ${newItemIds.has(inspiration.id) ? 'animate-new-item new-item-highlight' : ''}`}
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0 flex-1">
                    <h3 aria-label={inspiration.title} className={`text-base font-semibold ${styles.textPrimary} mb-1.5`}>
                      <ActionButton
                        type="button"
                        variant="ghost"
                        aria-label={`查看灵感详情：${inspiration.title}`}
                        onClick={() => void openDetail(inspiration.id)}
                        className="min-h-10 w-full justify-start rounded-sm border-0 bg-transparent px-0 py-0 text-left text-base font-semibold leading-[inherit] text-inherit shadow-none hover:bg-transparent hover:text-inherit hover:transform-none active:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-focus-ring"
                      >
                        <span className="line-clamp-2">{inspiration.title}</span>
                      </ActionButton>
                    </h3>
                    {inspiration.description && (
                      <p className={`text-sm ${styles.textSecondary} line-clamp-3`}>
                        {inspiration.description}
                      </p>
                    )}
                  </div>
                  <span className={`text-[10px] shrink-0 ${styles.textMuted}`}>
                    {formatBeijingTime(inspiration.updated_at)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 mb-4">
                  {inspiration.category && (
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                        inspirationCategoryClassNames[inspiration.category] || inspirationCategoryClassNames.其他
                      }`}
                    >
                      {inspiration.category}
                    </span>
                  )}
                  {isPromoted && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-studio-success-soft text-studio-success-contrast font-medium">
                      已转选题
                    </span>
                  )}
                  {recentCommentIds.has(inspiration.id) && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-studio-cyan-soft text-studio-cyan-contrast font-medium">
                      有新评论
                    </span>
                  )}
                </div>

                <div data-inspiration-actions className={`flex flex-col gap-2 pt-3 border-t ${styles.borderLight} sm:flex-row sm:items-center sm:justify-between`}>
                  <div className="flex items-center gap-2">
                    <ActionButton
                      type="button"
                      variant="icon"
                      aria-label={`点赞灵感：${inspiration.title}`}
                      aria-pressed={Boolean(inspiration.voted)}
                      aria-busy={votePendingIds.has(inspiration.id) || voteVerificationIds.has(inspiration.id)}
                      disabled={votePendingIds.has(inspiration.id) || voteVerificationIds.has(inspiration.id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleVote(inspiration.id);
                      }}
                      className={`min-h-10 min-w-10 flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                        inspiration.voted
                          ? 'bg-studio-primary/15 text-studio-primary-contrast'
                          : `${styles.bgTertiary} ${styles.textSecondary} hover:bg-studio-primary/10 hover:text-studio-primary-contrast`
                      } ${voteAnimatingIds.has(inspiration.id) ? 'animate-pulse-vote' : ''} disabled:opacity-50`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      {inspiration.votes}
                    </ActionButton>
                    <ActionButton
                      type="button"
                      variant="icon"
                      aria-label={`查看灵感讨论：${inspiration.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void openDetail(inspiration.id);
                      }}
                      className={`min-h-10 min-w-10 flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium ${styles.bgTertiary} ${styles.textSecondary} hover:bg-studio-primary/10 hover:text-studio-primary-contrast transition-all`}
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      {inspiration.comment_count || 0}
                    </ActionButton>
                  </div>

                  <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-end">
                    <span className={`max-w-28 truncate whitespace-nowrap text-[10px] ${styles.textMuted}`}>
                      {inspiration.creator_name || '匿名'}
                    </span>
                    {!isPromoted && canPromoteInspiration && (
                      <ActionButton
                        type="button"
                        variant="secondary"
                        onClick={(event) => {
                          event.stopPropagation();
                          void handlePromote(inspiration.id);
                        }}
                        disabled={promotingIds.has(inspiration.id) || promotionVerificationIds.has(inspiration.id) || similarTopicReview?.inspirationId === inspiration.id}
                        className={`min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2 text-xs font-medium ${styles.bgTertiary} ${styles.textSecondary} hover:bg-studio-success/10 hover:text-studio-success-contrast transition-all disabled:opacity-50`}
                      >
                        {promotingIds.has(inspiration.id) || similarTopicReview?.inspirationId === inspiration.id ? (
                          <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <ArrowRight className="w-3.5 h-3.5" />
                        )}
                        转为选题
                      </ActionButton>
                    )}
                    {isPromoted && inspiration.topic_id ? (
                      <ActionButton
                        type="button"
                        variant="ghost"
                        className="min-h-11 shrink-0 whitespace-nowrap"
                        onClick={(event) => {
                          event.stopPropagation();
                          const topicId = inspiration.topic_id;
                          if (typeof topicId === 'number') navigateToTopic(topicId);
                        }}
                      >
                        查看关联选题
                      </ActionButton>
                    ) : null}
                    {(canDeleteAnyInspiration || currentUserId === inspiration.creator_id) && (
                      <ActionButton
                        type="button"
                        variant="danger"
                        aria-label={`删除灵感：${inspiration.title}`}
                        aria-busy={deletingIds.has(inspiration.id) || deleteVerifyingIds.has(inspiration.id)}
                        disabled={!promotionRecoveryReady || promotionRecoveryStorageBlocked || deletingIds.has(inspiration.id) || deleteVerificationIds.has(inspiration.id) || promotionVerificationIds.has(inspiration.id)}
                        onClick={(event) => {
                          event.stopPropagation();
                          setPendingDeleteId(inspiration.id);
                        }}
                        className="h-10 w-10 min-h-10 min-w-10 p-2 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </ActionButton>
                    )}
                  </div>
                </div>
                {voteVerificationIds.has(inspiration.id) ? (
                  <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-amber/30 bg-studio-amber-soft px-3 py-2 text-xs text-studio-amber-contrast">
                    <span>点赞结果待确认；再次操作已暂停。</span>
                    <ActionButton
                      type="button"
                      variant="ghost"
                      className="min-h-10 px-2 text-xs"
                      aria-label={`只读核实点赞状态：${inspiration.title}`}
                      disabled={votePendingIds.has(inspiration.id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        void verifyVoteState(inspiration.id);
                      }}
                    >
                      只读核实
                    </ActionButton>
                  </div>
                ) : voteRetryIds.has(inspiration.id) ? (
                  <div role="status" className="mt-3 rounded-lg border border-studio-cyan/30 bg-studio-cyan-soft px-3 py-2 text-xs text-studio-cyan-contrast">
                    上次点赞状态已核实；再次操作会沿用原请求编号安全重试。
                  </div>
                ) : null}
                {deleteVerificationIds.has(inspiration.id) ? (
                  <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-amber/30 bg-studio-amber-soft px-3 py-2 text-xs text-studio-amber-contrast">
                    <span>删除结果待确认；再次删除已暂停。</span>
                    <ActionButton
                      type="button"
                      variant="ghost"
                      className="min-h-10 px-2 text-xs"
                      aria-label={`只读核实删除状态：${inspiration.title}`}
                      disabled={deleteVerifyingIds.has(inspiration.id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        void verifyInspirationDelete(inspiration.id);
                      }}
                    >
                      {deleteVerifyingIds.has(inspiration.id) ? '核实中…' : '只读核实'}
                    </ActionButton>
                  </div>
                ) : null}
                {promotionVerificationIds.has(inspiration.id) ? (
                  <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-amber/30 bg-studio-amber-soft px-3 py-2 text-xs text-studio-amber-contrast">
                    <span>转选题结果待确认；再次转化已暂停。</span>
                    <ActionButton
                      type="button"
                      variant="ghost"
                      className="min-h-10 px-2 text-xs"
                      aria-label={`只读核实转选题状态：${inspiration.title}`}
                      disabled={promotingIds.has(inspiration.id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        void verifyPromotionState(inspiration.id);
                      }}
                    >
                      只读核实
                    </ActionButton>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
  );
}
