import { describe, expect, test } from 'vitest';
import { InvalidApiResponseError, assertApiHealthResponse, readJsonApiResponse } from '../../src/platform/api-health.js';

const jsonResponse = (body: unknown, contentType = 'application/json') => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': contentType } });

describe('mobile API health response contract', () => {
  test('accepts a healthy JSON response', async () => {
    await expect(assertApiHealthResponse(jsonResponse({ success: true, status: 'ok' })))
      .resolves.toMatchObject({ success: true, status: 'ok' });
  });

  test('rejects an HTML app shell returned in place of JSON', async () => {
    const response = new Response('<html>app shell</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    await expect(assertApiHealthResponse(response)).rejects.toMatchObject({
      name: 'InvalidApiResponseError',
      code: 'INVALID_API_RESPONSE',
    });
  });

  test('rejects a response with a non-healthy status', async () => {
    await expect(assertApiHealthResponse(jsonResponse({ success: true, status: 'warming' })))
      .rejects.toBeInstanceOf(InvalidApiResponseError);
  });

  test('rejects malformed JSON', async () => {
    const response = new Response('{not-json', { status: 200, headers: { 'content-type': 'application/json' } });
    await expect(readJsonApiResponse(response)).rejects.toBeInstanceOf(InvalidApiResponseError);
  });
});
