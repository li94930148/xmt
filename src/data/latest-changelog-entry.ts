import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.273',
  date: '2026-12-14',
  title: '人员权限与内容制作流程整合更新',
  impactScope: ['人员管理', '权限管理', '创作与制作', '短剧分镜'],
  changes: [
    { type: 'fix', description: '成员资料修改只提交真实变化字段，保留附加角色；权限调整在旧库重启后保持。' },
    { type: 'fix', description: '关联选题读取异常不再阻断创作正文和历史；成片详情区分不存在、无权和临时故障。' },
    { type: 'improvement', description: '权限刷新和导航按当前授权同步；制作台跨页搜索与统计按可见范围汇总。' },
    { type: 'improvement', description: '短剧项目和分集支持单集分镜、镜头分派/批注/冲突保护及 CSV 导出。' },
    { type: 'improvement', description: '角色列表分别显示按主角色确定的查看和编辑范围；操作权限与记录范围仍由服务端分别裁决。' },
  ],
};
