import { latestChangelogEntry } from './latest-changelog-entry';
import type { ChangelogEntry } from './changelog-types';

export const recentChangelogEntries: ChangelogEntry[] = [
  latestChangelogEntry,
  {
    version: '10.1.274',
    date: '2026-12-25',
    title: '创作入口与版本历史读取修复',
    impactScope: ['创作管理', '选题', '看板'],
    changes: [
      { type: 'fix', description: '看板和选题入口按关联创作记录打开详情，缺少关联记录时保留选题入口。' },
      { type: 'fix', description: '版本历史暂时无法读取时仍可查看当前正文，并可重新读取历史。' },
      { type: 'fix', description: '无效的创作链接提示返回创作管理，避免反复请求。' },
      { type: 'fix', description: '加强富文本内容的安全保护。' },
    ],
  },
  {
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
  },
];
