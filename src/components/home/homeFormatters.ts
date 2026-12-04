export function formatStageElapsed(value?: string | null) {
  if (!value) return '阶段时间待确认';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const dateValue = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}+08:00`;
  const enteredAt = Date.parse(dateValue);
  const elapsed = Date.now() - enteredAt;
  if (!Number.isFinite(enteredAt) || elapsed < 0) return '阶段时间待确认';
  if (elapsed < 60 * 60 * 1000) return '停留不到 1 小时';
  if (elapsed < 24 * 60 * 60 * 1000) return `停留 ${Math.floor(elapsed / (60 * 60 * 1000))} 小时`;
  return `停留 ${Math.floor(elapsed / (24 * 60 * 60 * 1000))} 天`;
}
