import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ANDROID_PRODUCTION_ENDPOINTS, buildEnvironmentForProfile, resolveAndroidBuildProfile, validateAndroidProductionEndpoints } from '../../scripts/mobile-build-contract.mjs';
import { getNativeEndpointConfigurationErrorFor } from '../../src/platform/native-endpoint-contract.js';

const runtime = fs.readFileSync(path.join(process.cwd(), 'src/platform/runtime.ts'), 'utf8');
const nativeContract = fs.readFileSync(path.join(process.cwd(), 'src/platform/native-endpoint-contract.ts'), 'utf8');

describe('Android endpoint build contract', () => {
  test('production builds ignore ambient shell endpoints', () => {
    expect(resolveAndroidBuildProfile('production', {
      VITE_API_BASE_URL: 'https://localhost/api', VITE_SOCKET_BASE_URL: 'http://localhost',
    })).toEqual(ANDROID_PRODUCTION_ENDPOINTS);
    expect(buildEnvironmentForProfile(ANDROID_PRODUCTION_ENDPOINTS, { VITE_API_BASE_URL: 'https://localhost/api' }).VITE_API_BASE_URL)
      .toBe('https://lanyaomedia.com/api');
  });

  test.each([
    [ANDROID_PRODUCTION_ENDPOINTS, null],
    [{ apiBaseUrl: '', socketBaseUrl: '' }, 'ANDROID_PRODUCTION_ENDPOINT_MISSING'],
    [{ apiBaseUrl: '/api', socketBaseUrl: '/socket.io' }, 'ANDROID_PRODUCTION_ENDPOINT_FORBIDDEN'],
    [{ apiBaseUrl: 'https://localhost/api', socketBaseUrl: 'https://localhost' }, 'ANDROID_PRODUCTION_ENDPOINT_FORBIDDEN'],
    [{ apiBaseUrl: 'http://lanyaomedia.com/api', socketBaseUrl: 'http://lanyaomedia.com' }, 'ANDROID_PRODUCTION_API_ENDPOINT_INVALID'],
  ])('validates production endpoint profile %#', (profile, error) => {
    expect(validateAndroidProductionEndpoints(profile)).toBe(error);
  });

  test('requires explicit development endpoints', () => {
    expect(() => resolveAndroidBuildProfile('development', {})).toThrow(/ANDROID_DEVELOPMENT_ENDPOINT_MISSING/);
  });

  test('fails closed for invalid native runtime endpoints while preserving web and development modes', () => {
    expect(getNativeEndpointConfigurationErrorFor({ native: false, development: false })).toBeNull();
    expect(getNativeEndpointConfigurationErrorFor({ native: true, development: true })).toBeNull();
    for (const configuration of [
      { native: true, development: false },
      { native: true, development: false, apiBaseUrl: '/api', socketBaseUrl: '/socket.io' },
      { native: true, development: false, apiBaseUrl: 'https://localhost/api', socketBaseUrl: 'https://localhost' },
      { native: true, development: false, apiBaseUrl: 'http://lanyaomedia.com/api', socketBaseUrl: 'http://lanyaomedia.com' },
    ]) {
      expect(getNativeEndpointConfigurationErrorFor(configuration)).toBe('移动端构建配置无效，请安装正确版本。');
    }
    expect(getNativeEndpointConfigurationErrorFor({
      native: true, development: false, apiBaseUrl: 'https://lanyaomedia.com/api', socketBaseUrl: 'https://lanyaomedia.com',
    })).toBeNull();
  });

  test('runtime code does not restore the unsafe native same-origin fallback', () => {
    expect(runtime).toMatch(/NativeEndpointConfigurationError/);
    expect(nativeContract).toMatch(/移动端构建配置无效，请安装正确版本/);
    expect(runtime).not.toMatch(/if \(isNative\(\)\) return '\/api'/);
  });
});
