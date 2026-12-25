import { Search } from 'lucide-react';
import { ActionButton } from '@/components/studio';
import { useThemeStyles } from '../../hooks/useThemeStyles';

type Props = {
  searchTerm: string;
  listError: string;
  onSearchTermChange: (value: string) => void;
  onRetryList: () => void;
};

export default function ProductionListControls({ searchTerm, listError, onSearchTermChange, onRetryList }: Props) {
  const styles = useThemeStyles();

  return (
    <>
      <div className={`${styles.card} p-4`}>
        <div className="relative">
          <Search className={`absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 ${styles.textMuted}`} />
          <input
            type="text"
            aria-label="搜索创作记录"
            maxLength={200}
            value={searchTerm}
            onChange={(event) => onSearchTermChange(event.target.value)}
            placeholder="搜索选题标题或版本号..."
            className={`w-full pl-10 pr-4 py-2.5 ${styles.input} text-sm`}
          />
        </div>
      </div>

      {listError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-studio-border-soft bg-studio-coral-soft px-4 py-3 text-sm text-studio-coral-contrast">
          <span>{listError}</span>
          <ActionButton type="button" variant="secondary" onClick={onRetryList}>重新加载列表</ActionButton>
        </div>
      ) : null}
    </>
  );
}
