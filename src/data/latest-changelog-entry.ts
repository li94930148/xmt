import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.278',
  date: '2026-12-25',
  title: '短剧分镜场次筛选与编号修复',
  impactScope: ['短剧分镜'],
  changes: [{ type: 'fix', description: '筛选后仍可切换本集其他场次，新增场次默认编号按整集计算。' }],
};
