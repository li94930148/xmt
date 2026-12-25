import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.279',
  date: '2026-12-25',
  title: '创作查看与协作权限一致性',
  impactScope: ['创作管理', '协作编辑', '移动端'],
  changes: [
    { type: 'fix', description: '创作入口、正文和历史读取统一核验查看权限，授权变化后同步生效。' },
    { type: 'fix', description: '撤回查看权限后，已连接的协作成员停止接收新稿件和写入。' },
    { type: 'improvement', description: '权限重新读取时保留当前会话的未保存内容，确认后恢复页面。' },
  ],
};
