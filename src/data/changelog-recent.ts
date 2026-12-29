import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.282',
    date: '2026-12-26',
    title: '分镜新增草稿保留',
    impactScope: ['短剧分镜', '权限变化'],
    changes: [
      { type: 'fix', description: '权限复核、场次筛选和页面内返回时保留尚未提交的新场次与新镜头内容。' },
      { type: 'improvement', description: '编辑范围变化后保留只读草稿，可复制或清空，恢复后继续填写。' },
      { type: 'fix', description: '创建过程中离开再返回时继续等待，确认成功后清理已提交内容，避免重复操作。' },
    ],
  },
  {
    version: '10.1.281',
    date: '2026-12-26',
    title: '编剧定稿与归档保护',
    impactScope: ['短剧项目', '分集定稿'],
    changes: [
      { type: 'fix', description: '项目编剧可保存本集已审核通过稿件的定稿，固定当时正文和来源。' },
      { type: 'fix', description: '已归档剧目或剧集停止新增定稿，原有定稿继续可读。' },
    ],
  },
];
