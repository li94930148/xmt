import { expect, test } from 'vitest';
import { createSanitizedTestEnvironment, withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('sanitized test environments remove inherited secrets and restore caller state', async () => {
  const keys = ['XMT_TOKEN_ENCRYPTION_KEY', 'DATABASE_URL', 'NODE_ENV', 'CI', 'XMT_DB_PATH'];
  const original = new Map(keys.map((key) => [key, process.env[key]]));
  const restore = (key: string) => {
    const value = original.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };

  process.env.XMT_TOKEN_ENCRYPTION_KEY = 'synthetic-test-secret';
  process.env.DATABASE_URL = 'file:/tmp/synthetic-test.db';
  process.env.NODE_ENV = 'production';
  process.env.CI = 'false';

  try {
    const sanitized = createSanitizedTestEnvironment(process.env);
    expect(sanitized.XMT_TOKEN_ENCRYPTION_KEY).toBeUndefined();
    expect(sanitized.DATABASE_URL).toBeUndefined();
    expect(sanitized.NODE_ENV).toBe('test');
    expect(sanitized.CI).toBe('true');

    await withSanitizedTestEnvironment(async () => {
      expect(process.env.XMT_TOKEN_ENCRYPTION_KEY).toBeUndefined();
      expect(process.env.DATABASE_URL).toBeUndefined();
      expect(process.env.NODE_ENV).toBe('test');
      expect(process.env.CI).toBe('true');
      process.env.XMT_DB_PATH = '/tmp/native-test.db';
    });

    expect(process.env.XMT_TOKEN_ENCRYPTION_KEY).toBe('synthetic-test-secret');
    expect(process.env.DATABASE_URL).toBe('file:/tmp/synthetic-test.db');
    expect(process.env.NODE_ENV).toBe('production');
    expect(process.env.CI).toBe('false');
    expect(process.env.XMT_DB_PATH).toBe(original.get('XMT_DB_PATH'));
  } finally {
    for (const key of keys) restore(key);
  }
});
