import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'vitest';
import RoleContentScopeSummary from '../../src/pages/permission-management/RoleContentScopeSummary';

test('role list presents action scope separately from content-record scope', () => {
  const customRole = renderToStaticMarkup(createElement(RoleContentScopeSummary, { roleCode: 'custom-editor' }));
  assert.match(customRole, /aria-label="内容记录范围"/);
  assert.match(customRole, /查看：本人创建、负责人或参与的记录/);
  assert.match(customRole, /编辑：本人创建、负责人或参与的记录/);

  const memberRole = renderToStaticMarkup(createElement(RoleContentScopeSummary, { roleCode: 'member' }));
  assert.match(memberRole, /查看：所有内容记录/);
  assert.match(memberRole, /编辑：本人创建、负责人或参与的记录/);

  const cameraRole = renderToStaticMarkup(createElement(RoleContentScopeSummary, { roleCode: 'camera' }));
  assert.match(cameraRole, /查看：所有内容记录/);
  assert.match(cameraRole, /编辑：所有内容记录/);
});
