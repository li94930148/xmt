import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.271',
  date: '2026-12-09',
  title: '用户资料编辑保留启用状态与附加角色',
  impactScope: ['用户管理', '角色保留', '会话安全', '异常重试'],
  changes: [
    { type: 'fix', description: '用户列表与详情统一把启用状态序列化为布尔值，并兼容旧数据中的 0/1。' },
    { type: 'fix', description: '编辑用户只提交实际变更的字段，修改姓名不会误改启用状态。' },
    { type: 'fix', description: '修改主角色时保留其他已分配角色；仅身份状态实际改变时才撤销会话。' },
    { type: 'improvement', description: '编辑请求重试沿用原请求编号和字段，避免重复修改或误触发身份失效。' },
  ],
};
