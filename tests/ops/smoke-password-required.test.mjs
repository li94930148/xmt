import { describe, expect, test } from 'vitest';
import { getSmokePasswordForLogin, requireSmokePassword } from '../../scripts/require-smoke-password.mjs';

describe('smoke script credential requirements', () => {
  test('requires a nonblank password when no token is provided', () => {
    expect(() => requireSmokePassword({})).toThrow(/缺少必需的环境变量 SMOKE_PASSWORD/);
    expect(() => requireSmokePassword({ SMOKE_PASSWORD: '   ' })).toThrow(/缺少必需的环境变量 SMOKE_PASSWORD/);
    expect(requireSmokePassword({ SMOKE_PASSWORD: 'test-password' })).toBe('test-password');
  });

  test('skips password requirement when a token is already available', () => {
    expect(getSmokePasswordForLogin({ TOKEN: 'provided-token' })).toBe('');
  });

  test('requires a password when login must be performed', () => {
    expect(() => getSmokePasswordForLogin({})).toThrow(/缺少必需的环境变量 SMOKE_PASSWORD/);
  });
});
