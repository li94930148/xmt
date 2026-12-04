import { changelog, getChangeTypeColor, getChangeTypeLabel } from '@/data/changelog';

type ChangelogStyles = {
  textPrimary: string;
  textMuted: string;
  textSecondary: string;
  card: string;
  bgTertiary: string;
  border: string;
};

export default function ChangelogPanel({ styles, appVersion }: { styles: ChangelogStyles; appVersion: string }) {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className={`text-lg font-semibold ${styles.textPrimary}`}>版本更新</h2>
        <span className={`text-sm ${styles.textMuted}`}>当前版本：v{appVersion}</span>
      </div>
      <div className="space-y-5">
        {changelog.map((entry, index) => (
          <div key={`${entry.version}-${index}`} className={`overflow-hidden rounded-2xl ${styles.card}`}>
            <div className={`px-6 py-4 ${index === 0 ? 'bg-gradient-to-r from-studio-primary/10 to-studio-primary/10' : styles.bgTertiary}`}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className={`text-lg font-semibold ${styles.textPrimary}`}>v{entry.version}</h3>
                    {index === 0 ? <span className="rounded-full bg-studio-primary-button px-2 py-0.5 text-xs text-white">最新</span> : null}
                  </div>
                  <p className={`mt-1 text-sm ${styles.textMuted}`}>{entry.title}</p>
                </div>
                <span className={`text-sm ${styles.textMuted}`}>{entry.date}</span>
              </div>
            </div>
            <div className="space-y-3 p-6">
              {entry.changes.map((change, changeIndex) => (
                <div key={`${entry.version}-${changeIndex}`} className="flex items-start gap-3">
                  <span className={`inline-flex flex-shrink-0 items-center rounded border px-2 py-0.5 text-xs font-medium ${getChangeTypeColor(change.type)}`}>
                    {getChangeTypeLabel(change.type)}
                  </span>
                  <p className={`text-sm ${styles.textSecondary}`}>{change.description}</p>
                </div>
              ))}
              {entry.impactScope?.length ? (
                <div className={`border-t pt-4 ${styles.border}`}>
                  <p className={`mb-2 text-xs font-medium ${styles.textMuted}`}>影响范围</p>
                  <div className="flex flex-wrap gap-2">
                    {entry.impactScope.map((scope) => (
                      <span key={scope} className={`rounded-full border px-2.5 py-1 text-xs ${styles.border} ${styles.textSecondary}`}>
                        {scope}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
