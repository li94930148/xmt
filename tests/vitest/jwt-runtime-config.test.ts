import { describe, expect, it } from 'vitest';
import { readJwtRuntimeConfig, requireJwtSecret } from '../../api/config/jwt-runtime.js';

describe('JWT runtime configuration', () => {
  it('keeps the existing issuer and audience defaults', () => {
    expect(readJwtRuntimeConfig({})).toEqual({
      secret: undefined,
      v1Issuer: 'xmt-api',
      v1Audience: 'xmt-clients',
    });
  });

  it('trims issuer and audience while preserving the secret value', () => {
    expect(readJwtRuntimeConfig({
      JWT_SECRET: ' secret with legacy spacing ',
      JWT_V1_ISSUER: '  creator-api  ',
      JWT_V1_AUDIENCE: '  xmt-mobile  ',
    })).toEqual({
      secret: ' secret with legacy spacing ',
      v1Issuer: 'creator-api',
      v1Audience: 'xmt-mobile',
    });
  });

  it('requires JWT_SECRET with the existing missing-secret error', () => {
    expect(requireJwtSecret({ JWT_SECRET: 'configured-secret' })).toBe('configured-secret');
    expect(() => requireJwtSecret({})).toThrowError('JWT_SECRET_MISSING');
  });
});
