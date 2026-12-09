import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.272',
  date: '2026-12-09',
  title: '内置角色授权会保留管理员调整',
  impactScope: ['角色权限', '数据库初始化', '重启持久性'],
  changes: [
    { type: 'fix', description: '默认权限只在新库初始化或系统角色首次创建时写入，重启不会恢复已撤销的授权。' },
    { type: 'fix', description: '升级保留现有角色权限关联；无法从历史状态判断来源的配置留待人工核对。' },
    { type: 'improvement', description: '权限定义仍会兼容补齐，但目录更新不会改写角色授权。' },
  ],
};
