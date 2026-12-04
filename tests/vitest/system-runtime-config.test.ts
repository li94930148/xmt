import { describe, expect, it } from 'vitest';
import { readSystemRuntimeConfig } from '../../api/config/system-runtime.js';
import { getRuntimeEnvironment } from '../../api/config/runtime-environment.js';

describe('system runtime configuration', () => {
  it('uses the injected environment object unchanged', () => {
    const env = { NODE_ENV: 'test' };
    expect(getRuntimeEnvironment(env)).toBe(env);
  });

  it('keeps development defaults', () => {
    expect(readSystemRuntimeConfig({})).toEqual({
      environment: 'development',
      logLevel: 'info',
      androidPushEnabled: false,
      creatorAgentBindingKeyV1: '',
      instanceId: 'unknown',
    });
  });

  it('keeps test logging quiet and requires exact feature-switch values', () => {
    expect(readSystemRuntimeConfig({
      NODE_ENV: 'test',
      XMT_ANDROID_PUSH_ENABLED: 'true',
      XMT_CREATOR_AGENT_BINDING_KEY_V1: 'binding-key',
      XMT_INSTANCE_ID: '  xmt-worker-2  ',
      HOSTNAME: 'host-fallback',
    })).toMatchObject({
      environment: 'test',
      logLevel: 'silent',
      androidPushEnabled: true,
      creatorAgentBindingKeyV1: 'binding-key',
      instanceId: 'xmt-worker-2',
    });
    expect(readSystemRuntimeConfig({ XMT_ANDROID_PUSH_ENABLED: '1' }).androidPushEnabled).toBe(false);
  });

  it('uses configured log level and the hostname when the instance id is blank', () => {
    expect(readSystemRuntimeConfig({
      LOG_LEVEL: 'debug',
      XMT_INSTANCE_ID: '  ',
      HOSTNAME: '  host-3  ',
    })).toMatchObject({ logLevel: 'debug', instanceId: 'host-3' });
  });
});
