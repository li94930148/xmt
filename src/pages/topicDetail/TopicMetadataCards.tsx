import type { ReactNode } from 'react';
import { Calendar, FileText, User as UserIcon } from 'lucide-react';
import type { Topic } from '@/types';
import type { AssignableTopicUser } from '@/api/topics';
import { formatBeijingDate } from '@/lib/utils';
import { getPlatformLabel } from '@/platform/platform-labels';
import { useThemeStyles } from '@/hooks/useThemeStyles';

type TopicMetadataCardsProps = {
  topic: Pick<Topic, 'creator_name' | 'assignee_name'>;
  users: AssignableTopicUser[];
  assigneeId: number;
  deadline: string;
  platform: string;
  editDetails: boolean;
  canEditTopic: boolean;
  saveRecoveryActive: boolean;
  isOverdue: boolean;
  userDirectoryLoadState: 'loading' | 'ready' | 'error';
  userDirectoryFeedback: ReactNode;
  showUserDirectoryFeedback: boolean;
  onAssigneeChange: (assigneeId: number) => void;
  onDeadlineChange: (deadline: string) => void;
  onPlatformChange: (platform: string) => void;
  onStartEditing: () => void;
};

export default function TopicMetadataCards({
  topic,
  users,
  assigneeId,
  deadline,
  platform,
  editDetails,
  canEditTopic,
  saveRecoveryActive,
  isOverdue,
  userDirectoryLoadState,
  userDirectoryFeedback,
  showUserDirectoryFeedback,
  onAssigneeChange,
  onDeadlineChange,
  onPlatformChange,
  onStartEditing,
}: TopicMetadataCardsProps) {
  const styles = useThemeStyles();
  const enabledUsers = users.filter((user) => user.enabled);
  const currentAssigneeUnavailable = assigneeId && !users.some((user) => user.id === assigneeId);
  const assigneeDisabled = !canEditTopic
    || saveRecoveryActive
    || userDirectoryLoadState === 'loading'
    || (userDirectoryLoadState === 'error' && users.length === 0);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      <div className={`${styles.bgTertiary} rounded-lg p-4`}>
        <div className={`flex items-center gap-2 ${styles.textSecondary} mb-2`}>
          <UserIcon className="w-4 h-4" />
          <span className="text-sm">提交人</span>
        </div>
        <p className={`${styles.textPrimary} font-medium`}>{topic.creator_name}</p>
      </div>
      <div className={`${styles.bgTertiary} rounded-lg p-4`}>
        <div className={`flex items-center gap-2 ${styles.textSecondary} mb-2`}>
          <UserIcon className="w-4 h-4" />
          <span id="topic-assignee-label" className="text-sm">负责人</span>
        </div>
        {editDetails ? (
          <select
            id="topic-assignee"
            name="topic-assignee"
            aria-labelledby="topic-assignee-label"
            value={assigneeId}
            disabled={assigneeDisabled}
            onChange={(event) => onAssigneeChange(parseInt(event.target.value))}
            className={`w-full px-3 py-2 ${styles.bgInput} ${styles.borderInput} rounded-lg ${styles.textPrimary} focus:outline-none focus:ring-2 focus:ring-studio-primary`}
          >
            <option value={0}>未分配</option>
            {currentAssigneeUnavailable ? (
              <option value={assigneeId}>{topic.assignee_name || '当前负责人（暂不可确认）'}</option>
            ) : null}
            {enabledUsers.map((user) => (
              <option key={user.id} value={user.id}>{user.name}</option>
            ))}
          </select>
        ) : (
          <p
            className={`${styles.textPrimary} font-medium cursor-pointer hover:text-studio-primary transition-colors`}
            onClick={() => {
              if (canEditTopic && !saveRecoveryActive) onStartEditing();
            }}
          >
            {assigneeId ? topic.assignee_name || users.find((user) => user.id === assigneeId)?.name || '负责人信息暂不可用' : '未指派'}
          </p>
        )}
        {showUserDirectoryFeedback ? userDirectoryFeedback : null}
      </div>
      <div className={`${styles.bgTertiary} rounded-lg p-4`}>
        <div className={`flex items-center gap-2 ${styles.textSecondary} mb-2`}>
          <Calendar className="w-4 h-4" />
          <span id="topic-deadline-label" className="text-sm">截止时间</span>
        </div>
        {editDetails ? (
          <input
            id="topic-deadline"
            name="topic-deadline"
            aria-labelledby="topic-deadline-label"
            type="date"
            value={deadline}
            disabled={!canEditTopic || saveRecoveryActive}
            onChange={(event) => onDeadlineChange(event.target.value)}
            className={`w-full px-3 py-2 ${styles.bgInput} ${styles.borderInput} rounded-lg ${styles.textPrimary} focus:outline-none focus:ring-2 focus:ring-studio-primary`}
          />
        ) : (
          <button
            type="button"
            aria-label={`${formatBeijingDate(deadline)}，编辑截止时间`}
            disabled={!canEditTopic || saveRecoveryActive}
            className={`font-medium cursor-pointer bg-transparent p-0 text-left transition-colors hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-primary disabled:cursor-default disabled:opacity-100 ${isOverdue ? 'text-studio-coral-contrast' : `${styles.textPrimary} hover:text-studio-primary-contrast`}`}
            onClick={() => {
              if (canEditTopic && !saveRecoveryActive) onStartEditing();
            }}
          >
            {formatBeijingDate(deadline)}
          </button>
        )}
      </div>
      <div className={`${styles.bgTertiary} rounded-lg p-4`}>
        <div className={`flex items-center gap-2 ${styles.textSecondary} mb-2`}>
          <FileText className="w-4 h-4" />
          <span id="topic-platform-label" className="text-sm">发布平台</span>
        </div>
        {editDetails ? (
          <input
            id="topic-platform"
            name="topic-platform"
            aria-labelledby="topic-platform-label"
            type="text"
            value={platform}
            readOnly={!canEditTopic || saveRecoveryActive}
            onChange={(event) => onPlatformChange(event.target.value)}
            className={`w-full px-3 py-2 ${styles.bgInput} ${styles.borderInput} rounded-lg ${styles.textPrimary} focus:outline-none focus:ring-2 focus:ring-studio-primary ${styles.textPlaceholder}`}
            placeholder="输入发布平台"
          />
        ) : (
          <p
            className={`${styles.textPrimary} font-medium cursor-pointer hover:text-studio-primary transition-colors`}
            onClick={() => {
              if (canEditTopic && !saveRecoveryActive) onStartEditing();
            }}
          >
            {getPlatformLabel(platform) || '-'}
          </p>
        )}
      </div>
    </div>
  );
}
