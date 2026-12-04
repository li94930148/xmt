import { describe, expect, it } from 'vitest';
import type { Production } from '../../src/types';
import {
  buildSidebarVersionEntries,
  buildVersionEntries,
  normalizeVersionContent,
  parseVersionParts,
  syncTone,
  versionChangeLabel,
  versionSyncLabel,
  type HistoryVersion,
} from '../../src/pages/production/productionDetailVersions';

function makeProduction(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    version: 'v2.0',
    content: 'current content',
    status: 'draft',
    operator_name: '编辑 A',
    created_at: '2026-11-20 10:00:00',
    updated_at: '2026-11-21 10:00:00',
    ...overrides,
  } as Production;
}

function makeHistory(id: number, version: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    production_id: 42,
    version,
    change_type: 'minor',
    content: `content ${version}`,
    content_markdown: `markdown ${version}`,
    status: 'review',
    operator_name: '编辑 B',
    created_at: '2026-11-19 10:00:00',
    version_state: 'historical',
    material_draft_snapshot_html: null,
    ...overrides,
  } as HistoryVersion;
}

describe('production detail version presentation', () => {
  it('returns no version rows until the production record is available', () => {
    expect(buildVersionEntries(null, [], null)).toEqual([]);
  });

  it('uses current markdown when available and keeps the empty-content fallback', () => {
    const production = makeProduction({ contentMarkdown: 'current markdown' });
    const [current] = buildVersionEntries(production, [], null);

    expect(current.contentMarkdown).toBe('current markdown');
    expect(normalizeVersionContent('', '')).toContain('暂无内容');
  });

  it('deduplicates a linked history row and uses its authoritative snapshot', () => {
    const listed = makeHistory(7, 'v1.9', { content: 'list content' });
    const linked = makeHistory(7, 'v1.9', {
      content: 'linked content',
      material_draft_snapshot_html: '<p>snapshot</p>',
      version_state: 'superseded',
    });
    const entries = buildVersionEntries(makeProduction(), [listed], linked);

    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({
      id: 'history-7',
      content: 'linked content',
      materialDraftSnapshotHtml: '<p>snapshot</p>',
      versionState: 'superseded',
    });
  });

  it('shows the latest minor per major, prefers current ties, and retains a selected older version', () => {
    const current = { ...buildVersionEntries(makeProduction({ version: 'v3.2' }), [], null)[0] };
    const sameVersionHistory = { ...makeHistory(30, 'v3.2'), id: 'history-30', isCurrent: false } as unknown as ReturnType<typeof buildVersionEntries>[number];
    const latestV2 = { ...makeHistory(21, 'v2.4'), id: 'history-21', isCurrent: false } as unknown as ReturnType<typeof buildVersionEntries>[number];
    const latestV1 = { ...makeHistory(12, 'v1.2'), id: 'history-12', isCurrent: false } as unknown as ReturnType<typeof buildVersionEntries>[number];
    const selectedOld = { ...makeHistory(10, 'v1.0'), id: 'history-10', isCurrent: false } as unknown as ReturnType<typeof buildVersionEntries>[number];

    expect(buildSidebarVersionEntries([current, sameVersionHistory, latestV2, latestV1, selectedOld], 'history-10'))
      .toEqual([current, latestV2, latestV1, selectedOld]);
  });

  it('keeps version labels and collaboration tones stable', () => {
    const current = buildVersionEntries(makeProduction(), [], null)[0];
    const superseded = { ...current, isCurrent: false, versionState: 'superseded' as const };

    expect(parseVersionParts('v12.3')).toEqual({ major: 12, minor: 3 });
    expect(parseVersionParts('legacy')).toEqual({ major: 1, minor: 0 });
    expect(versionChangeLabel('major')).toBe('另开新版');
    expect(versionChangeLabel('minor')).toBe('小修保存');
    expect(versionChangeLabel('unknown')).toBe('当前生效');
    expect(versionSyncLabel(current, true)).toBe('需切换');
    expect(versionSyncLabel(superseded, false)).toBe('已替代');
    expect(syncTone('saving')).toBe('cyan');
    expect(syncTone('saved')).toBe('success');
    expect(syncTone('conflicted')).toBe('coral');
    expect(syncTone('connected')).toBe('muted');
  });
});
