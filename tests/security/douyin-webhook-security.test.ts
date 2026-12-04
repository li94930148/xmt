import crypto from 'node:crypto';
import { afterEach, describe, expect, test, vi } from 'vitest';

const { verifyWebhook } = await import('../../api/services/douyin/webhook.service.js');
const payload = '{"event":"authorize","event_id":"local-security-test"}';

afterEach(() => vi.unstubAllEnvs());

describe('Douyin webhook signature verification', () => {
  test('fails closed when no webhook secret is configured', () => {
    vi.stubEnv('DOUYIN_WEBHOOK_SECRET', '');
    expect(verifyWebhook(payload)).toBe(false);
  });

  test('rejects absent, malformed, or mismatched signatures', () => {
    vi.stubEnv('DOUYIN_WEBHOOK_SECRET', 'webhook-security-test-secret');
    const expected = crypto.createHmac('sha256', 'webhook-security-test-secret').update(payload).digest('hex');
    const invalidValues = [undefined, 'a', `${expected}00`, 'not-hex!', crypto.createHash('sha256').update(payload).digest('hex')];
    for (const value of invalidValues) expect(verifyWebhook(payload, value)).toBe(false);
  });

  test('accepts a matching HMAC signature', () => {
    vi.stubEnv('DOUYIN_WEBHOOK_SECRET', 'webhook-security-test-secret');
    const expected = crypto.createHmac('sha256', 'webhook-security-test-secret').update(payload).digest('hex');
    expect(verifyWebhook(payload, expected)).toBe(true);
  });
});
