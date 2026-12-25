import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.276',
  date: '2026-12-25',
  title: '创作与发布跨页搜索',
  impactScope: ['创作管理', '发布管理'],
  changes: [
    { type: 'improvement', description: '创作和发布列表在当前账号可见范围内搜索全部分页，匹配总数随搜索更新。' },
  ],
};
