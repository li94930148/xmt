import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.281',
  date: '2026-12-26',
  title: '编剧定稿与归档保护',
  impactScope: ['短剧项目', '分集定稿'],
  changes: [
    { type: 'fix', description: '项目编剧可保存本集已审核通过稿件的定稿，固定当时正文和来源。' },
    { type: 'fix', description: '已归档剧目或剧集停止新增定稿，原有定稿继续可读。' },
  ],
};
