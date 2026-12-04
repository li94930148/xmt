import type { Production, ProductionHistory } from '../../types';

export type HistoryVersion = ProductionHistory & {
  content_markdown?: string;
  content_json?: string;
};

export type VersionEntry = {
  id: string;
  version: string;
  changeType: 'minor' | 'major' | 'current';
  content: string;
  contentMarkdown: string;
  status: string;
  operatorName?: string;
  createdAt: string;
  isCurrent: boolean;
  versionState?: 'historical' | 'superseded';
  materialDraftSnapshotHtml?: string | null;
};

export function normalizeVersionContent(contentMarkdown?: string, content?: string) {
  return contentMarkdown || content || '<p class="text-studio-text-muted">暂无内容</p>';
}

export function parseVersionParts(version: string) {
  const match = String(version || 'v1.0').match(/^v?(\d+)\.(\d+)$/);

  if (!match) {
    return { major: 1, minor: 0 };
  }

  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
  };
}

export function versionChangeLabel(changeType?: string) {
  if (changeType === 'major') return '另开新版';
  if (changeType === 'minor') return '小修保存';
  return '当前生效';
}

export function versionSyncLabel(entry: VersionEntry, needsSwitch: boolean) {
  if (needsSwitch && entry.isCurrent) return '需切换';
  if (entry.isCurrent) return '当前生效';
  if (entry.versionState === 'superseded') return '已替代';
  return '历史版本';
}

export function syncTone(syncStatus: string): 'cyan' | 'success' | 'coral' | 'muted' {
  if (syncStatus === 'saving') return 'cyan';
  if (syncStatus === 'saved') return 'success';
  if (syncStatus === 'conflicted' || syncStatus === 'error') return 'coral';
  return 'muted';
}

export function buildVersionEntries(
  production: Production | null,
  history: HistoryVersion[],
  linkedHistoryVersion: HistoryVersion | null,
): VersionEntry[] {
  if (!production) return [];

  const source = production as Production & { contentMarkdown?: string; content_markdown?: string };
  const currentEntry: VersionEntry = {
    id: 'current',
    version: production.version || 'v1.0',
    changeType: 'current',
    content: production.content || '',
    contentMarkdown: normalizeVersionContent(
      source.contentMarkdown || source.content_markdown,
      production.content,
    ),
    status: production.status,
    operatorName: production.operator_name,
    createdAt: production.updated_at || production.created_at,
    isCurrent: true,
  };

  const historyById = new Map<number, HistoryVersion>(history.map((record) => [record.id, record]));
  if (linkedHistoryVersion) historyById.set(linkedHistoryVersion.id, linkedHistoryVersion);
  const historyEntries: VersionEntry[] = Array.from(historyById.values()).map((record) => ({
    id: `history-${record.id}`,
    version: record.version || 'v1.0',
    changeType: record.change_type === 'major' ? 'major' : 'minor',
    content: record.content || '',
    contentMarkdown: normalizeVersionContent(record.content_markdown, record.content),
    status: record.status,
    operatorName: record.operator_name,
    createdAt: record.created_at,
    isCurrent: false,
    versionState: record.version_state,
    materialDraftSnapshotHtml: record.material_draft_snapshot_html,
  }));

  return [currentEntry, ...historyEntries];
}

export function buildSidebarVersionEntries(versionEntries: VersionEntry[], selectedVersionId: string): VersionEntry[] {
  const latestByMajor = new Map<number, VersionEntry>();

  for (const entry of versionEntries) {
    const { major, minor } = parseVersionParts(entry.version);
    const existing = latestByMajor.get(major);

    if (!existing) {
      latestByMajor.set(major, entry);
      continue;
    }

    const existingParts = parseVersionParts(existing.version);
    const isHigherMinor = minor > existingParts.minor;
    const isSameMinorButCurrentPreferred = minor === existingParts.minor && entry.isCurrent && !existing.isCurrent;

    if (isHigherMinor || isSameMinorButCurrentPreferred) {
      latestByMajor.set(major, entry);
    }
  }

  const visibleEntries = Array.from(latestByMajor.values());
  const selectedEntry = versionEntries.find((entry) => entry.id === selectedVersionId);
  if (selectedEntry && !visibleEntries.some((entry) => entry.id === selectedEntry.id)) visibleEntries.push(selectedEntry);
  return visibleEntries.sort((a, b) => {
    const aParts = parseVersionParts(a.version);
    const bParts = parseVersionParts(b.version);

    if (aParts.major !== bParts.major) {
      return bParts.major - aParts.major;
    }

    return bParts.minor - aParts.minor;
  });
}
