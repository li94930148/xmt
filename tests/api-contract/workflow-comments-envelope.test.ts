import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addComment, deleteComment, getComments } from '../../src/api/workflow';

const workflowMocks = vi.hoisted(() => ({
  canAccessTopic: vi.fn(() => true),
  execute: vi.fn(async () => undefined),
  executeInsert: vi.fn(async () => 42),
  queryAll: vi.fn(async () => [{ id: 7, content: '稿件评论', operator_name: '测试用户' }]),
  resolveCommentTopicScope: vi.fn(async () => ({ id: 17 })),
}));

vi.mock('../../api/routes/workflow/common.js', () => ({
  authenticate: (_request: unknown, _response: unknown, next: (error?: unknown) => void) => next(),
  canAccessTopic: workflowMocks.canAccessTopic,
  execute: workflowMocks.execute,
  executeInsert: workflowMocks.executeInsert,
  queryAll: workflowMocks.queryAll,
  requirePermission: () => (_request: unknown, _response: unknown, next: (error?: unknown) => void) => next(),
  resolveCommentTopicScope: workflowMocks.resolveCommentTopicScope,
}));

const { default: commentsRouter } = await import('../../api/routes/workflow/comments.js');

describe('workflow comments response envelope', () => {
  let server: Server | null = null;
  let baseUrl = '';

  beforeEach(async () => {
    workflowMocks.canAccessTopic.mockReturnValue(true);
    workflowMocks.execute.mockResolvedValue(undefined);
    workflowMocks.executeInsert.mockResolvedValue(42);
    workflowMocks.queryAll.mockResolvedValue([{ id: 7, content: '稿件评论', operator_name: '测试用户' }]);
    workflowMocks.resolveCommentTopicScope.mockResolvedValue({ id: 17 });

    const app = express();
    app.use(express.json());
    app.use('/api/workflow', commentsRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server?.once('listening', resolve));
    const address = server?.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;

    const nativeFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => (
      nativeFetch(new URL(String(input), baseUrl), init)
    ));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (server) await new Promise<void>((resolve, reject) => server?.close((error) => error ? reject(error) : resolve()));
    server = null;
  });

  it('uses success envelopes on the wire while keeping the client return values compatible', async () => {
    const wireResponse = await fetch(`${baseUrl}/api/workflow/comments?target_type=topic&target_id=17`);
    expect(wireResponse.status).toBe(200);
    expect(await wireResponse.json()).toEqual({
      success: true,
      data: [{ id: 7, content: '稿件评论', operator_name: '测试用户' }],
    });

    await expect(getComments('topic', 17)).resolves.toEqual([
      { id: 7, content: '稿件评论', operator_name: '测试用户' },
    ]);
    await expect(addComment('topic', 17, '新评论')).resolves.toEqual({
      message: '评论添加成功',
      commentId: 42,
    });
    await expect(deleteComment(7)).resolves.toEqual({ message: '评论删除成功' });
  });

  it('returns stable validation and authorization error envelopes without changing status codes', async () => {
    const invalid = await fetch(`${baseUrl}/api/workflow/comments`);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      success: false,
      error: '缺少必要参数',
      message: '缺少必要参数',
      code: 'VALIDATION_ERROR',
    });

    workflowMocks.canAccessTopic.mockReturnValue(false);
    const forbidden = await fetch(`${baseUrl}/api/workflow/comments?target_type=topic&target_id=17`);
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({
      success: false,
      error: '无权限查看该评论',
      message: '无权限查看该评论',
      code: 'PERMISSION_DENIED',
    });
  });
});
