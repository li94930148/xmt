import type { DailyReport, DailyReportItem, SaveDailyReportDraftPayload } from '../../api/dailyReports';

const reportFields = [
  { key: 'today', title: '今日工作' },
  { key: 'tomorrow', title: '明日计划' },
  { key: 'coordination', title: '需要协调事项' },
];

export function normalizeDailyReportItems(report: DailyReport | null): DailyReportItem[] {
  return reportFields.map((field, index) => {
    const item = report?.items.find((entry) => entry.sectionKey === field.key);
    return {
      id: item?.id,
      sectionKey: field.key,
      title: field.title,
      contentMd: item?.contentMd || '',
      sortOrder: index,
    };
  });
}

export function hasDailyReportContent(items: DailyReportItem[]) {
  return items.some((item) => item.contentMd.trim());
}

type DailyReportSnapshot = {
  id: number;
  userId: number;
  reportDate: string;
  status: string;
  manualSummaryMd: string;
  riskLevel: string;
  version: number;
  teamId: number | null;
  templateId: number | null;
  autoSummary: unknown;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: number | null;
  reviewComment: string;
  items: Array<{
    sectionKey: string;
    title: string;
    contentMd: string;
    sourceType: string | null;
    sourceId: number | null;
    sortOrder: number;
    meta: unknown;
  }>;
};

export type DraftSaveRecovery = {
  schemaVersion: 1;
  userId: number;
  reportDate: string;
  payload: {
    reportDate: string;
    version?: number;
    manualSummaryMd: string;
    riskLevel: SaveDailyReportDraftPayload['riskLevel'];
    items: DailyReportItem[];
  };
  baseline: DailyReportSnapshot | null;
  templateId: number | null;
  phase: 'pending' | 'safe-retry' | 'conflict' | 'saved';
  lastError: string;
};

export function dailyReportRecoveryKey(userId: number, reportDate: string) {
  return `xmt:daily-report-draft-recovery:v1:${userId}:${reportDate}`;
}

export function readDraftSaveRecovery(key: string, userId: number | null, reportDate: string): DraftSaveRecovery | null {
  if (userId === null || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as DraftSaveRecovery;
    if (value?.schemaVersion !== 1 || value.userId !== userId || value.reportDate !== reportDate
      || value.payload?.reportDate !== reportDate || !Array.isArray(value.payload.items)
      || !['pending', 'safe-retry', 'conflict', 'saved'].includes(value.phase)) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stableValue(entry)]));
  }
  return value;
}

export function stableEqual(left: unknown, right: unknown) {
  return JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right));
}

export function reportSnapshot(report: DailyReport | null): DailyReportSnapshot | null {
  if (!report) return null;
  return {
    id: report.id,
    userId: report.userId,
    reportDate: report.reportDate,
    status: report.status,
    manualSummaryMd: report.manualSummaryMd || '',
    riskLevel: report.riskLevel,
    version: report.version,
    teamId: report.teamId ?? null,
    templateId: report.templateId ?? null,
    autoSummary: report.autoSummary ?? null,
    submittedAt: report.submittedAt ?? null,
    reviewedAt: report.reviewedAt ?? null,
    reviewedBy: report.reviewedBy ?? null,
    reviewComment: report.reviewComment || '',
    items: (report.items || []).map((item, index) => ({
      sectionKey: String(item.sectionKey || ''),
      title: String(item.title || ''),
      contentMd: String(item.contentMd || ''),
      sourceType: item.sourceType ?? null,
      sourceId: item.sourceId ?? null,
      sortOrder: Number.isFinite(item.sortOrder) ? Number(item.sortOrder) : index,
      meta: item.meta ?? null,
    })).map((item, index) => ({ item, index }))
      .sort((left, right) => left.item.sortOrder - right.item.sortOrder || left.index - right.index)
      .map(({ item }) => item),
  };
}

export function expectedDraftMatches(report: DailyReport | null, recovery: DraftSaveRecovery) {
  const current = reportSnapshot(report);
  if (!current || current.userId !== recovery.userId || current.reportDate !== recovery.reportDate
    || current.status !== 'draft'
    || current.id <= 0
    || (recovery.baseline && current.id !== recovery.baseline.id)
    || current.version !== (recovery.baseline?.version ?? 0) + 1
    || current.manualSummaryMd !== recovery.payload.manualSummaryMd.trim()
    || current.riskLevel !== recovery.payload.riskLevel
    || current.teamId !== (recovery.baseline?.teamId ?? null)
    || current.templateId !== recovery.templateId
    || !stableEqual(current.autoSummary, recovery.baseline?.autoSummary ?? null)
    || current.submittedAt !== (recovery.baseline?.submittedAt ?? null)
    || current.reviewedAt !== (recovery.baseline?.reviewedAt ?? null)
    || current.reviewedBy !== (recovery.baseline?.reviewedBy ?? null)
    || current.reviewComment !== (recovery.baseline?.reviewComment ?? '')) return false;
  const expectedItems = recovery.payload.items.map((item, index) => ({
    sectionKey: String(item.sectionKey || '').trim(),
    title: String(item.title || '').trim(),
    contentMd: String(item.contentMd || '').trim(),
    sourceType: null,
    sourceId: null,
    sortOrder: Number.isFinite(item.sortOrder) ? Number(item.sortOrder) : index,
    meta: null,
  })).map((item, index) => ({ item, index }))
    .sort((left, right) => left.item.sortOrder - right.item.sortOrder || left.index - right.index)
    .map(({ item }) => item);
  return stableEqual(current.items, expectedItems);
}

export function isKnownPreWriteRejection(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return status === 400 || status === 401 || status === 403 || status === 409;
}
