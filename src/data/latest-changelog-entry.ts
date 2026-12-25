import type { ChangelogEntry } from './changelog-types';

export const latestChangelogEntry: ChangelogEntry = {
  version: '10.1.274',
  date: '2026-12-25',
  title: '短剧协作与内容安全检查完善',
  impactScope: ['短剧项目', '分镜', '权限管理', '持续验证', '内容安全'],
  changes: [
    { type: 'improvement', description: '短剧项目和分镜操作增加自动检查，覆盖分集信息、项目成员范围、镜头编号、并发修改和清单导出。' },
    { type: 'fix', description: '更新内容清洗及相关依赖，修复生产依赖审计报告的安全问题。' },
    { type: 'fix', description: '权限复核和分镜刷新时保留未保存的镜头修改；发现服务器新版本时提示选择合并或采用服务器版本。' },
    { type: 'fix', description: '修复桌面新建创作链接和移动端初始化草稿误报，无效创作链接可返回列表。' },
  ],
};
