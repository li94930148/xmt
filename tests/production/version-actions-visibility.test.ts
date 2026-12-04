import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const pageSource = fs.readFileSync(path.join(root, 'src/pages/ProductionDetail.tsx'), 'utf8');
const source = fs.readFileSync(path.join(root, 'src/pages/production/ProductionVersionSidebar.tsx'), 'utf8');
const buttonSource = fs.readFileSync(
  path.join(root, 'src/features/reactbits-appearance/ReactBitsButtonSlot.tsx'),
  'utf8',
);

function extractVersionActionBlock() {
  const actionStart = source.indexOf('>版本操作<');
  assert.ok(actionStart > 0, '缺少版本操作标题');
  const actionEnd = source.indexOf('关联选题', actionStart);
  assert.ok(actionEnd > actionStart, '版本操作区块边界异常');
  return source.slice(actionStart, actionEnd);
}

function testVersionActionsNotHiddenByBreakpoint() {
  assert.ok(
    !/showSidebar \? 'flex' : 'hidden'/.test(source),
    '版本操作不得随历史列表折叠隐藏',
  );
  assert.ok(!source.includes('flex-col xl:flex'), '禁止 xl:flex 强制显示/隐藏侧栏');
  assert.ok(source.includes('flex flex-col self-start overflow-visible'), '版本侧栏应始终可见且不裁切');
}

function testCoreActionsAlwaysMounted() {
  for (const label of ['当前版本查看 / 编辑', '小修保存', '另开新版', '提交审核']) {
    assert.ok(source.includes(label), `缺少核心操作：${label}`);
  }
  const actionBlock = extractVersionActionBlock();
  assert.ok(!actionBlock.includes('showSidebar ?'), '版本操作按钮不得随侧栏折叠隐藏');
  assert.ok(actionBlock.includes('flex flex-wrap'), '小修/另开新版应可换行而不是固定两列裁切');
  assert.ok(!actionBlock.includes('grid grid-cols-2'), '禁止刚性两列导致按钮被裁');
}

function testButtonsMayShrinkNotClip() {
  assert.ok(!buttonSource.includes('shrink-0 appearance-none'), '按钮不应强制 shrink-0 导致溢出裁切');
  assert.ok(buttonSource.includes('min-w-0 shrink'), '按钮应允许在窄容器收缩/换行');
}

function testPermissionRulesPreserved() {
  assert.ok(
    /const canEditProduction = production\?\.can_edit === true/.test(pageSource),
    '编辑范围应以详情 API 返回的服务端 can_edit 结果为准',
  );
  assert.ok(
    /hasPermission\('production:update'\)/.test(pageSource) && /selectedVersionId === 'current'/.test(pageSource) && /!superseded/.test(pageSource),
    '正文写入必须同时要求 production:update、服务端编辑范围、当前版本且未被替代',
  );
  const mutationSource = fs.readFileSync(
    path.join(root, 'src/pages/production/productionDetailMutationHandlers.ts'),
    'utf8',
  );
  assert.ok(mutationSource.includes('!canEditSelectedVersion || superseded'), '保存操作仍须校验权限和过期状态');
  assert.ok(pageSource.includes('当前账号缺少创作更新权限'), '缺少 production:update 时要说明具体只读原因');
  assert.ok(pageSource.includes('当前显示的是历史版本，仅供查看'), '历史稿件要说明当前只读的是非当前版本');
  assert.ok(pageSource.includes('当前账号不在这篇稿件的编辑范围内'), '无服务端稿件编辑范围时要说明具体只读原因');
  assert.ok(pageSource.includes('当前版本已被替代，仅可查看'), '协作中被新版本替代的稿件要明确说明只读状态');
  assert.ok(!pageSource.includes('协同自动同步'), '只读稿件不能显示协同自动同步的保存承诺');
  assert.ok(pageSource.includes("editData.status === 'draft'"), '保留提交审核状态判断');
  assert.ok(source.includes("onVersionedSave('major')"), '侧栏仍提供另开新版操作');
  assert.ok(pageSource.includes('onVersionedSave={(action)'), '页面将版本操作连接到独立写入处理器');
  assert.ok(mutationSource.includes("versionAction === 'major'"), '写入处理器保留另开新版业务分支');
}

function testNoViewportWidthGatingForActions() {
  const actionBlock = extractVersionActionBlock();
  assert.ok(!actionBlock.includes('innerWidth'), '操作按钮禁止依赖窗口宽度');
  assert.ok(!actionBlock.includes('matchMedia'), '操作按钮禁止依赖媒体查询 JS');
}

describe('production version action visibility', () => {
  it('does not hide the sidebar at a responsive breakpoint', testVersionActionsNotHiddenByBreakpoint);
  it('keeps core actions mounted and allows them to wrap', testCoreActionsAlwaysMounted);
  it('allows action buttons to shrink instead of clipping', testButtonsMayShrinkNotClip);
  it('preserves server permission and version rules', testPermissionRulesPreserved);
  it('does not gate actions on viewport width in JavaScript', testNoViewportWidthGatingForActions);
});
