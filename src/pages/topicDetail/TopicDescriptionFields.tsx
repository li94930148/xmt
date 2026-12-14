import { useThemeStyles } from '@/hooks/useThemeStyles';

type TopicDescriptionFieldsProps = {
  projectBackground: string;
  targetAudience: string;
  editDescription: boolean;
  canEditDescription: boolean;
  saveRecoveryActive: boolean;
  onProjectBackgroundChange: (value: string) => void;
  onTargetAudienceChange: (value: string) => void;
  onStartEditing: () => void;
};

export default function TopicDescriptionFields({
  projectBackground,
  targetAudience,
  editDescription,
  canEditDescription,
  saveRecoveryActive,
  onProjectBackgroundChange,
  onTargetAudienceChange,
  onStartEditing,
}: TopicDescriptionFieldsProps) {
  const styles = useThemeStyles();

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
      <div className={`${styles.bgTertiary} rounded-lg p-4`}>
        <div className="flex items-center justify-between mb-2">
          <h2 id="topic-project-background-label" className={`${styles.textSecondary} text-sm font-medium`}>项目背景</h2>
          {canEditDescription && (
            <button type="button" aria-label="编辑项目背景" onClick={onStartEditing} className="text-xs text-studio-primary hover:text-studio-primary">编辑</button>
          )}
        </div>
        {editDescription ? (
          <textarea
            id="topic-project-background"
            name="topic-project-background"
            aria-labelledby="topic-project-background-label"
            value={projectBackground}
            readOnly={!canEditDescription || saveRecoveryActive}
            onChange={(event) => onProjectBackgroundChange(event.target.value)}
            rows={4}
            className={`w-full px-3 py-2 ${styles.bgInput} ${styles.borderInput} rounded-lg ${styles.textPrimary} focus:outline-none focus:ring-2 focus:ring-studio-primary resize-none`}
            placeholder="项目背景..."
          />
        ) : (
          <p className={`${styles.textPrimary} text-sm leading-relaxed whitespace-pre-wrap`}>
            {projectBackground || '无'}
          </p>
        )}
      </div>
      <div className={`${styles.bgTertiary} rounded-lg p-4`}>
        <div className="flex items-center justify-between mb-2">
          <h2 id="topic-target-audience-label" className={`${styles.textSecondary} text-sm font-medium`}>目标受众</h2>
          {canEditDescription && (
            <button type="button" aria-label="编辑目标受众" onClick={onStartEditing} className="text-xs text-studio-primary hover:text-studio-primary">编辑</button>
          )}
        </div>
        {editDescription ? (
          <textarea
            id="topic-target-audience"
            name="topic-target-audience"
            aria-labelledby="topic-target-audience-label"
            value={targetAudience}
            readOnly={!canEditDescription || saveRecoveryActive}
            onChange={(event) => onTargetAudienceChange(event.target.value)}
            rows={4}
            className={`w-full px-3 py-2 ${styles.bgInput} ${styles.borderInput} rounded-lg ${styles.textPrimary} focus:outline-none focus:ring-2 focus:ring-studio-primary resize-none`}
            placeholder="目标受众..."
          />
        ) : (
          <p className={`${styles.textPrimary} text-sm leading-relaxed whitespace-pre-wrap`}>
            {targetAudience || '无'}
          </p>
        )}
      </div>
    </div>
  );
}
