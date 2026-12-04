import { ChevronLeft, ChevronRight, Edit3, FileText } from 'lucide-react';
import { ActionButton, ResponsiveTableShell } from '@/components/studio';
import LoadingState from '../../components/common/LoadingState';
import { useThemeStyles } from '../../hooks/useThemeStyles';
import { formatBeijingDate } from '../../lib/utils';
import type { Production } from '../../types';

type Props = {
  productions: Production[];
  total: number;
  page: number;
  totalPages: number;
  searchTerm: string;
  loading: boolean;
  listError: string;
  writesLocked: boolean;
  onPageStep: (direction: -1 | 1) => void;
  onOpen: (productionId: number) => void;
  onEdit: (production: Production) => void;
};

const topicStatusColors: Record<string, string> = {
  pending: 'bg-studio-amber-soft text-studio-amber-contrast border-studio-border-soft',
  approved: 'bg-studio-success-soft text-studio-success-contrast border-studio-border-soft',
  rejected: 'bg-studio-coral-soft text-studio-coral-contrast border-studio-border-soft',
  production: 'bg-studio-primary-soft text-studio-primary-contrast border-studio-border-soft',
  shooting: 'bg-studio-violet-soft text-studio-violet-contrast border-studio-border-soft',
  publishing: 'bg-studio-cyan-soft text-studio-cyan-contrast border-studio-border-soft',
  completed: 'bg-studio-surface-soft text-studio-text-muted border-studio-border-soft',
};

const topicStatusText: Record<string, string> = {
  pending: '待审核', approved: '已通过', rejected: '已驳回', production: '创作中',
  shooting: '成片制作', publishing: '发布中', completed: '已完成',
};

const productionStatusColors: Record<string, string> = {
  draft: 'bg-studio-amber-soft text-studio-amber-contrast border-studio-border-soft',
  review: 'bg-studio-primary-soft text-studio-primary-contrast border-studio-border-soft',
  approved: 'bg-studio-success-soft text-studio-success-contrast border-studio-border-soft',
  rejected: 'bg-studio-coral-soft text-studio-coral-contrast border-studio-border-soft',
};

const productionStatusText: Record<string, string> = {
  draft: '草稿', review: '审核中', approved: '已通过', rejected: '已驳回',
};

export default function ProductionListTable({
  productions,
  total,
  page,
  totalPages,
  searchTerm,
  loading,
  listError,
  writesLocked,
  onPageStep,
  onOpen,
  onEdit,
}: Props) {
  const styles = useThemeStyles();
  const normalizedSearchTerm = searchTerm.toLowerCase();
  const filteredProductions = productions.filter((production) => (
    String(production.topic_title ?? '').toLowerCase().includes(normalizedSearchTerm)
    || String(production.version ?? '').toLowerCase().includes(normalizedSearchTerm)
  ));

  return (
    <ResponsiveTableShell
      className={styles.card}
      footer={(
        <div className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${styles.border}`}>
          <p className={`text-sm ${styles.textMuted}`}>
            共 {total} 条 · 第 {page} / {totalPages} 页{searchTerm ? ` · 当前页匹配 ${filteredProductions.length} 条` : ''}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onPageStep(-1)}
              disabled={page <= 1 || loading}
              className={`inline-flex min-h-10 items-center gap-1 rounded-button px-3 py-2 text-sm ${styles.buttonSecondary} disabled:cursor-not-allowed disabled:opacity-45`}
            >
              <ChevronLeft className="h-4 w-4" /> 上一页
            </button>
            <button
              type="button"
              onClick={() => onPageStep(1)}
              disabled={page >= totalPages || loading}
              className={`inline-flex min-h-10 items-center gap-1 rounded-button px-3 py-2 text-sm ${styles.buttonSecondary} disabled:cursor-not-allowed disabled:opacity-45`}
            >
              下一页 <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    >
      <table className="w-full min-w-[760px]">
        <thead>
          <tr className={styles.tableHeader}>
            <th className={`px-6 py-3.5 text-left text-xs font-semibold uppercase tracking-wider ${styles.textMuted}`}>关联选题</th>
            <th className={`px-6 py-3.5 text-left text-xs font-semibold uppercase tracking-wider ${styles.textMuted}`}>版本</th>
            <th className={`px-6 py-3.5 text-left text-xs font-semibold uppercase tracking-wider ${styles.textMuted}`}>状态</th>
            <th className={`px-6 py-3.5 text-left text-xs font-semibold uppercase tracking-wider ${styles.textMuted}`}>负责人</th>
            <th className={`px-6 py-3.5 text-left text-xs font-semibold uppercase tracking-wider ${styles.textMuted}`}>创建时间</th>
            <th className="sticky right-0 z-20 w-[104px] border-l border-studio-border-soft bg-studio-surface-soft px-2 py-3.5 text-right text-xs font-semibold uppercase tracking-wider text-studio-text-muted">操作</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr><td colSpan={6} className="px-6 py-12 text-center"><LoadingState type="inline" text="正在加载创作稿件…" className="min-h-24 justify-center" /></td></tr>
          ) : filteredProductions.length === 0 && listError ? (
            <tr><td colSpan={6} className={`px-6 py-12 text-center ${styles.textSecondary}`}>列表暂不可用，请先重新加载确认内容。</td></tr>
          ) : filteredProductions.length === 0 ? (
            <tr><td colSpan={6} className={`px-6 py-12 text-center ${styles.textSecondary}`}>暂无创作记录</td></tr>
          ) : filteredProductions.map((production) => (
            <tr key={production.id} className={`group border-t ${styles.tableRow} ${styles.tableHover}`}>
              <td className="px-6 py-4">
                <button
                  type="button"
                  onClick={() => onOpen(production.id)}
                  className="flex items-center gap-2 text-studio-primary transition-colors hover:text-studio-primary-contrast focus-visible:text-studio-primary-contrast"
                >
                  <FileText className="h-4 w-4" />
                  <span className="font-medium">{production.topic_title}</span>
                </button>
              </td>
              <td className={`px-6 py-4 ${styles.textSecondary}`}>{production.version}</td>
              <td className="px-6 py-4">
                {(['draft', 'review'] as string[]).includes(production.status) ? (
                  <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs ${productionStatusColors[production.status]}`}>
                    {productionStatusText[production.status]}
                  </span>
                ) : (
                  <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs ${topicStatusColors[production.topic_status || 'production']}`}>
                    {topicStatusText[production.topic_status || 'production']}
                  </span>
                )}
              </td>
              <td className={`px-6 py-4 ${styles.textSecondary}`}>{production.operator_name}</td>
              <td className={`px-6 py-4 ${styles.textSecondary}`}>{formatBeijingDate(production.created_at)}</td>
              <td className="sticky right-0 z-10 w-[104px] border-l border-studio-border-soft bg-studio-surface px-2 py-3 transition-colors group-hover:bg-studio-surface-soft">
                <div className="flex items-center gap-1">
                  <ActionButton
                    type="button"
                    variant="icon"
                    onClick={() => onOpen(production.id)}
                    className="h-10 w-10 min-h-10 min-w-10 p-2 text-studio-text-muted transition hover:bg-studio-surface-soft hover:text-studio-cyan-contrast"
                    title="查看详情"
                    aria-label={`查看创作记录 ${production.topic_title}`}
                  >
                    <FileText className="h-4 w-4" />
                  </ActionButton>
                  <ActionButton
                    type="button"
                    variant="icon"
                    onClick={() => onEdit(production)}
                    disabled={writesLocked}
                    className="h-10 w-10 min-h-10 min-w-10 p-2 text-studio-text-secondary transition hover:border-studio-border-active hover:text-studio-text-primary"
                    title="编辑记录"
                    aria-label={`编辑创作记录 ${production.topic_title}`}
                    aria-disabled={writesLocked}
                  >
                    <Edit3 className="h-4 w-4" />
                  </ActionButton>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ResponsiveTableShell>
  );
}
