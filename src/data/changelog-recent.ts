import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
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
  {
    version: '10.1.280',
    date: '2026-12-26',
    title: '网页端维护范围调整',
    impactScope: ['网页端', '项目维护'],
    changes: [
      { type: 'improvement', description: '停止维护桌面采集客户端和安卓应用，继续支持桌面及手机浏览器办公。' },
      { type: 'improvement', description: '抖音驾驶舱移除客户端绑定入口，已有作品、趋势和报表继续可用。' },
    ],
  },
];
