import { sanitizeServerErrorPayload } from '../../api/utils/response.js';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

beforeAll(() => vi.stubEnv('JWT_SECRET', 'error-response-sanitization-test-secret'));
afterAll(() => vi.unstubAllEnvs());

describe('server error response sanitization', () => {
  test('removes SQL and sensitive parameters from public error payloads', () => {
    const unsafe = {
      message: '操作失败',
      error: {
        sql: 'SELECT * FROM users WHERE password_hash = ?',
        params: ['sensitive-value'],
        name: 'DatabaseError',
      },
    };
    const sanitized = sanitizeServerErrorPayload(unsafe, 'test-request-id') as Record<string, unknown>;
    expect(sanitized).toEqual({ message: '操作失败', success: false, code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(sanitized)).not.toContain('password_hash');
    expect(JSON.stringify(sanitized)).not.toContain('sensitive-value');
  });

  test('preserves validated v1 error envelopes while rejecting extra implementation fields', () => {
    const v1Error = {
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: '暂时无法完成操作，请稍后重试。',
        requestId: '123e4567-e89b-42d3-a456-426614174000',
      },
    };
    expect(sanitizeServerErrorPayload(v1Error)).toEqual(v1Error);

    const malformedV1Error = {
      success: false,
      error: { ...v1Error.error, sql: 'SELECT secret', params: ['private-value'] },
    };
    const sanitized = sanitizeServerErrorPayload(malformedV1Error) as Record<string, unknown>;
    expect(sanitized).toEqual({ success: false, code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(sanitized)).not.toContain('SELECT secret');
    expect(JSON.stringify(sanitized)).not.toContain('private-value');
  });

  test.each([
    [{}, { page: 1, limit: 50, offset: 0 }],
    [{ page: '2', limit: '9999' }, { page: 2, limit: 100, offset: 100 }],
    [{ page: '-1', limit: 'x' }, { page: 1, limit: 50, offset: 0 }],
  ])('normalizes workflow pagination %#', async (query, expected) => {
    const { parseListPagination } = await import('../../api/routes/workflow.js');
    expect(parseListPagination(query)).toEqual(expected);
  });
});
