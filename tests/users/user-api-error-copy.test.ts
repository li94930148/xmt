import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

describe('user API error copy', () => {
  it('uses Chinese fallbacks while preserving readable server messages', async () => {
    const originalFetch = globalThis.fetch;
    const {
      createUser,
      deleteUser,
      getActivityLogs,
      getAssignableRoles,
      getLogs,
      getUser,
      getUserCreateRequestStatus,
      getUserDeleteRequestStatus,
      getUserUpdateRequestStatus,
      getUsers,
      updateUser,
    } = await import('../../src/api/users.js');

    try {
      const fallbackCases = [
        ['member list', () => getUsers(), '成员列表加载失败'],
        ['member detail', () => getUser(7), '成员信息加载失败'],
        ['member creation verification', () => getUserCreateRequestStatus('request'), '无法确认成员是否已创建，请重新核实'],
        ['member update verification', () => getUserUpdateRequestStatus('request', 7), '无法确认成员信息是否已更新，请重新核实'],
        ['member deletion verification', () => getUserDeleteRequestStatus('request', 7), '无法确认成员是否已删除，请重新核实'],
        ['assignable roles', () => getAssignableRoles(), '可分配角色列表加载失败'],
        ['member creation', () => createUser({ username: 'test', password: 'unused' }), '成员创建失败'],
        ['member update', () => updateUser(7, { name: 'test' }), '成员信息更新失败'],
        ['member deletion', () => deleteUser(7), '成员删除失败'],
        ['member operation logs', () => getLogs(), '成员操作记录加载失败'],
        ['member activity logs', () => getActivityLogs(), '成员活动记录加载失败'],
      ] as const;
      globalThis.fetch = async () => new Response('not-json', { status: 503 });

      for (const [label, request, expectedMessage] of fallbackCases) {
        await assert.rejects(
          () => request(),
          (error) => {
            assert.ok(error instanceof Error);
            assert.equal(error.message, expectedMessage, `${label} uses a Chinese fallback`);
            return true;
          },
        );
      }

      globalThis.fetch = async () => new Response(JSON.stringify({ message: '成员目录暂时不可用，请稍后重试。' }), { status: 503 });
      await assert.rejects(
        () => getUsers(),
        (error) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, '成员目录暂时不可用，请稍后重试。');
          return true;
        },
        'a server-provided error remains visible instead of being replaced by the fallback',
      );

      globalThis.fetch = async () => new Response(JSON.stringify({ success: false, error: '成员目录正在维护，请稍后重试。' }), { status: 503 });
      await assert.rejects(
        () => getUsers(),
        (error) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, '成员目录正在维护，请稍后重试。');
          return true;
        },
        'standardized server errors remain readable',
      );

    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('unwraps standardized user and pagination responses while retaining legacy reads', async () => {
    const originalFetch = globalThis.fetch;
    const {
      createUser,
      deleteUser,
      getActivityLogs,
      getAssignableRoles,
      getLogs,
      getUser,
      getUserCreateRequestStatus,
      getUserDeleteRequestStatus,
      getUserUpdateRequestStatus,
      getUsers,
      updateUser,
    } = await import('../../src/api/users.js');
    const user = { id: 7, username: 'member-7', name: '成员七', email: 'member7@example.invalid', role: 'member', enabled: 1 };
    const enabledUser = { ...user, enabled: true };
    const disabledUser = { ...user, id: 8, username: 'member-8', enabled: false };
    const log = { id: 1, user_id: 7, action: 'update', target: 'user', detail: '成员更新' };

    try {
      globalThis.fetch = async (input, init) => {
        const path = String(input);
        const method = init?.method ?? 'GET';
        if (path.includes('/users?')) {
          return new Response(JSON.stringify({ success: true, data: [user, { ...user, id: 8, username: 'member-8', enabled: 0 }], pagination: { page: 2, limit: 10, total: 21 } }));
        }
        if (path.includes('/users/logs?')) {
          return new Response(JSON.stringify({ success: true, data: [log], pagination: { page: 1, limit: 20, total: 1 } }));
        }
        if (path.includes('/users/activity-logs?')) {
          return new Response(JSON.stringify({ success: true, data: [log], pagination: { page: 1, limit: 20, total: 1 } }));
        }
        if (path.endsWith('/users/assignable-roles')) {
          return new Response(JSON.stringify({ success: true, data: [{ id: 3, code: 'member', name: '成员' }] }));
        }
        if (path.includes('/users/create-requests/')) {
          return new Response(JSON.stringify({ success: true, data: { state: 'created', userId: 8 } }));
        }
        if (path.includes('/users/update-requests/')) {
          return new Response(JSON.stringify({ success: true, data: { state: 'updated' } }));
        }
        if (path.includes('/users/delete-requests/')) {
          return new Response(JSON.stringify({ success: true, data: { state: 'deleted' } }));
        }
        if (method === 'POST') {
          return new Response(JSON.stringify({ success: true, message: '用户创建成功', data: { userId: 8, idempotent_replay: false } }));
        }
        if (method === 'PUT') {
          return new Response(JSON.stringify({ success: true, message: '用户更新成功', data: { idempotent_replay: true } }));
        }
        if (method === 'DELETE') {
          return new Response(JSON.stringify({ success: true, message: '用户删除成功', data: { idempotent_replay: false } }));
        }
        return new Response(JSON.stringify({ success: true, data: user }));
      };

      assert.deepEqual(await getUsers({ page: 2, limit: 10 }), { data: [enabledUser, disabledUser], total: 21, page: 2, limit: 10 });
      assert.deepEqual(await getUser(7), enabledUser);
      assert.deepEqual(await getUserCreateRequestStatus('request'), { state: 'created', userId: 8 });
      assert.deepEqual(await getUserUpdateRequestStatus('request', 7), { state: 'updated' });
      assert.deepEqual(await getUserDeleteRequestStatus('request', 7), { state: 'deleted' });
      assert.deepEqual(await getAssignableRoles(), [{ id: 3, code: 'member', name: '成员' }]);
      assert.deepEqual(await createUser({ username: 'new-member', password: 'unused' }), {
        userId: 8, idempotent_replay: false, message: '用户创建成功',
      });
      assert.deepEqual(await updateUser(7, { name: '更新名称' }), { idempotent_replay: true, message: '用户更新成功' });
      assert.deepEqual(await deleteUser(7), { idempotent_replay: false, message: '用户删除成功' });
      assert.deepEqual(await getLogs(), { data: [log], total: 1, page: 1, limit: 20 });
      assert.deepEqual(await getActivityLogs(), { data: [log], total: 1 });

      globalThis.fetch = async () => new Response(JSON.stringify({ data: [user], total: 1, page: 1, limit: 200 }));
      assert.deepEqual(await getUsers(), { data: [enabledUser], total: 1, page: 1, limit: 200 }, 'legacy numeric enabled values are normalized during rollout');

      globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: [{ ...user, enabled: 2 }], pagination: { page: 1, limit: 10, total: 1 } }));
      await assert.rejects(() => getUsers(), /成员启用状态格式不正确/, 'unknown enabled values fail the list read instead of becoming enabled or disabled');
      globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: { ...user, enabled: null } }));
      await assert.rejects(() => getUser(7), /成员启用状态格式不正确/, 'unknown enabled values fail the detail read as well');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

});
