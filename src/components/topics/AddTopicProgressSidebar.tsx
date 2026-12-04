import { formatBeijingDate } from '../../lib/utils';
import { getPlatformLabel } from '../../platform/platform-labels';
import type { useThemeStyles } from '../../hooks/useThemeStyles';
import type { User } from '../../types';
import type { TopicDraft } from '../../utils/topicDraft';

type Styles = Pick<ReturnType<typeof useThemeStyles>, 'bgSecondary' | 'border' | 'textPrimary' | 'textSecondary' | 'progressBg'>;

type AddTopicProgressSidebarProps = {
  formData: TopicDraft;
  users: User[];
  creatorName?: string;
  styles: Styles;
};

export function AddTopicProgressSidebar({ formData, users, creatorName, styles }: AddTopicProgressSidebarProps) {
  const projectDetailsStarted = Boolean(
    formData.projectBackground || formData.targetAudience || formData.expectedGoal || formData.budget,
  );
  const outlineStarted = !formData.outline.includes('请输入');
  const assigneeName = formData.assignee_id
    ? users.find((user) => user.id === parseInt(formData.assignee_id))?.name || '已选择负责人（姓名暂不可用）'
    : '-';

  return (
    <div className="space-y-6">
      <section className={`${styles.bgSecondary} rounded-xl ${styles.border} overflow-hidden`}>
        <div className={`px-6 py-4 border-b ${styles.border}`}>
          <h3 className={`text-sm font-medium ${styles.textSecondary}`}>预览信息</h3>
        </div>
        <div className="p-4 space-y-4">
          <div>
            <p className="text-xs text-studio-text-muted mb-1">选题标题</p>
            <p className={`${styles.textPrimary} font-medium`}>{formData.title || '未输入标题'}</p>
          </div>
          <div>
            <p className="text-xs text-studio-text-muted mb-1">发布平台</p>
            <p className={styles.textSecondary}>{getPlatformLabel(formData.platform) || '-'}</p>
          </div>
          <div>
            <p className="text-xs text-studio-text-muted mb-1">截止日期</p>
            <p className={styles.textSecondary}>{formatBeijingDate(formData.deadline)}</p>
          </div>
          <div>
            <p className="text-xs text-studio-text-muted mb-1">负责人</p>
            <p className={styles.textSecondary}>{assigneeName}</p>
          </div>
          <div className={`pt-4 border-t ${styles.border}`}>
            <p className="text-xs text-studio-text-muted mb-1">状态</p>
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-studio-amber/20 text-studio-amber-contrast rounded-full text-xs">
              待审核
            </span>
          </div>
          <div className={`pt-4 border-t ${styles.border}`}>
            <p className="text-xs text-studio-text-muted mb-1">创建人</p>
            <p className={styles.textSecondary}>{creatorName}</p>
          </div>
        </div>
      </section>

      <section className={`${styles.bgSecondary} rounded-xl ${styles.border} overflow-hidden`}>
        <div className={`px-6 py-4 border-b ${styles.border}`}>
          <h3 className={`text-sm font-medium ${styles.textSecondary}`}>填写进度</h3>
        </div>
        <div className="p-4">
          <div className="space-y-3">
            <ProgressRow label="基本信息" complete={Boolean(formData.title)} styles={styles} />
            <ProgressRow label="项目资料" complete={projectDetailsStarted} styles={styles} />
            <ProgressRow label="大纲结构" complete={outlineStarted} styles={styles} />
          </div>
        </div>
      </section>
    </div>
  );
}

function ProgressRow({ label, complete, styles }: { label: string; complete: boolean; styles: Styles }) {
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span className={styles.textSecondary}>{label}</span>
        <span className={complete ? 'text-studio-success-contrast' : 'text-studio-text-muted'}>
          {complete ? '已填写' : '未填写'}
        </span>
      </div>
      <div className={`h-1.5 ${styles.progressBg} rounded-full overflow-hidden`}>
        <div
          className={`h-full rounded-full transition-all ${complete ? 'bg-studio-success' : 'bg-studio-surface-soft'}`}
          style={{ width: complete ? '100%' : '0%' }}
        />
      </div>
    </div>
  );
}
