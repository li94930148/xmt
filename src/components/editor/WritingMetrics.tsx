import { useState } from 'react';
import { estimatedReadingMinutes, MAX_WRITING_GOAL, parseWritingGoal } from './writingMetricUtils';

interface WritingMetricsProps {
  count: number;
  readOnly: boolean;
  storageKey?: string;
}

type GoalPersistenceFailure = { action: 'save'; value: number } | { action: 'clear'; value: null };

function readStoredGoal(storageKey?: string): number | null {
  if (!storageKey) return null;
  try {
    return parseWritingGoal(localStorage.getItem(storageKey) || '');
  } catch {
    return null;
  }
}

export default function WritingMetrics({ count, readOnly, storageKey }: WritingMetricsProps) {
  const [goal, setGoal] = useState<number | null>(() => readStoredGoal(storageKey));
  const [persistenceFailure, setPersistenceFailure] = useState<GoalPersistenceFailure | null>(null);
  const readingMinutes = estimatedReadingMinutes(count);
  const progress = goal ? Math.min(100, Math.round((count / goal) * 100)) : 0;

  const writeGoal = (nextGoal: number | null) => {
    if (!storageKey) return;
    if (nextGoal === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, String(nextGoal));
  };

  const updateGoal = (value: string) => {
    const nextGoal = parseWritingGoal(value);
    setGoal(nextGoal);
    if (!storageKey) {
      setPersistenceFailure(null);
      return;
    }
    try {
      writeGoal(nextGoal);
      setPersistenceFailure(null);
    } catch {
      setPersistenceFailure(nextGoal === null ? { action: 'clear', value: null } : { action: 'save', value: nextGoal });
    }
  };

  const retryGoalPersistence = () => {
    if (!storageKey || !persistenceFailure) return;
    try {
      writeGoal(persistenceFailure.value);
      setPersistenceFailure(null);
    } catch {
      // Keep the visible failure and retry action until local storage is available.
    }
  };

  return (
    <div className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-studio-text-secondary">
      <span aria-label={`当前字数 ${count}`}>字数 {count}</span>
      <label className="inline-flex items-center gap-1.5">
        <span>目标</span>
        <input
          type="number"
          name="writingGoal"
          min="1"
          max={MAX_WRITING_GOAL}
          step="1"
          inputMode="numeric"
          value={goal ?? ''}
          disabled={readOnly}
          onChange={(event) => updateGoal(event.target.value)}
          aria-label="目标字数"
          placeholder="未设置"
          title={storageKey ? '只在当前设备和账号保存' : '仅在当前页面有效'}
          className="xmt-field w-24 min-w-0 py-1 text-xs"
        />
      </label>
      {goal !== null && (
        <span role="progressbar" aria-label="写作目标进度" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-studio-surface-elevated">
            <span className="block h-full rounded-full bg-studio-primary" style={{ width: `${progress}%` }} />
          </span>
          <span>{progress}%</span>
        </span>
      )}
      {persistenceFailure ? (
        <div role="alert" aria-live="assertive" className="flex flex-wrap items-center gap-2 rounded-lg border border-studio-coral/30 bg-studio-coral/10 px-3 py-2 text-studio-coral-contrast">
          <span>{persistenceFailure.action === 'save'
            ? '目标已在当前页面更新，但未能保存到本机；刷新后可能丢失。'
            : '目标已在当前页面清除，但本机旧记录仍可能保留；刷新后可能重新出现。'}</span>
          <button type="button" onClick={retryGoalPersistence} className="xmt-btn xmt-btn-secondary min-h-10 px-3 py-1 text-xs">
            {persistenceFailure.action === 'save' ? '重试保存目标' : '重试清除目标'}
          </button>
        </div>
      ) : null}
      <span title="按每分钟约 300 字估算">预计阅读 {readingMinutes} 分钟</span>
    </div>
  );
}
