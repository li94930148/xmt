import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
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
  {
    version: '10.1.279',
    date: '2026-12-25',
    title: '创作查看与协作权限一致性',
    impactScope: ['创作管理', '协作编辑', '移动端'],
    changes: [
      { type: 'fix', description: '创作入口、正文和历史读取统一核验查看权限，授权变化后同步生效。' },
      { type: 'fix', description: '撤回查看权限后，已连接的协作成员停止接收新稿件和写入。' },
      { type: 'improvement', description: '权限重新读取时保留当前会话的未保存内容，确认后恢复页面。' },
    ],
  },
];
