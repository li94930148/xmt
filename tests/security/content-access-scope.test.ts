import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  canAccessTopic,
  canEditAllContent,
  canEditTopic,
  canViewAllContent,
} from '../../api/utils/access.js';
import {
  getContentRecordScopeLabel,
  getPrimaryRoleContentAccessScope,
} from '../../shared/content-access-scope.js';

const relatedTopic = { creator_id: 7, assignee_id: 8, participant_id: null };
const unrelatedTopic = { creator_id: 70, assignee_id: 80, participant_id: null };

function user(id: number, role: string) {
  return { id, role } as never;
}

test('primary-role content scope is explicit and independent from action permissions', () => {
  const globalEditors = ['admin', 'editor', 'copywriter', 'post_production', 'camera'];
  for (const role of globalEditors) {
    assert.deepEqual(getPrimaryRoleContentAccessScope(role), { view: 'all', edit: 'all' }, role);
    assert.equal(canViewAllContent(user(5, role)), true, `${role} views all records`);
    assert.equal(canEditAllContent(user(5, role)), true, `${role} edits all records`);
    assert.equal(canEditTopic(user(5, role), unrelatedTopic), true, `${role} record scope is global`);
  }

  for (const role of ['director', 'member']) {
    assert.deepEqual(getPrimaryRoleContentAccessScope(role), { view: 'all', edit: 'related' }, role);
    assert.equal(canViewAllContent(user(5, role)), true, `${role} views all records`);
    assert.equal(canEditAllContent(user(5, role)), false, `${role} does not receive global edit scope`);
    assert.equal(canEditTopic(user(5, role), unrelatedTopic), false, `${role} cannot edit an unrelated record`);
  }

  const customRoleWithUpdateAction = user(7, 'custom-editor');
  assert.deepEqual(getPrimaryRoleContentAccessScope('custom-editor'), { view: 'related', edit: 'related' });
  assert.equal(getContentRecordScopeLabel('all'), '所有内容记录');
  assert.equal(getContentRecordScopeLabel('related'), '本人创建、负责人或参与的记录');
  assert.equal(canAccessTopic(customRoleWithUpdateAction, relatedTopic), true, 'created, assigned, or participating records remain in scope');
  assert.equal(canAccessTopic(customRoleWithUpdateAction, unrelatedTopic), false, 'an action grant does not widen object scope');
  assert.equal(canEditTopic(customRoleWithUpdateAction, unrelatedTopic), false, 'custom roles keep per-record edit scope');
  assert.deepEqual(getPrimaryRoleContentAccessScope(undefined), { view: 'related', edit: 'related' });
});
