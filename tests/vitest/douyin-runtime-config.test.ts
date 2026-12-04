import { describe, expect, it } from 'vitest';
import { readDouyinRuntimeConfig } from '../../api/config/douyin-runtime.js';

describe('Douyin runtime configuration', () => {
  it('uses empty credentials and no explicit dashboard mode by default', () => {
    expect(readDouyinRuntimeConfig({})).toEqual({
      clientKey: '',
      clientSecret: '',
      redirectUri: '',
      webhookSecret: '',
      officialDashboardMode: undefined,
    });
  });

  it('reads configured credentials and dashboard mode without altering their values', () => {
    expect(readDouyinRuntimeConfig({
      DOUYIN_CLIENT_KEY: 'client-key',
      DOUYIN_CLIENT_SECRET: ' client-secret ',
      DOUYIN_REDIRECT_URI: 'https://xmt.example/callback',
      DOUYIN_WEBHOOK_SECRET: 'webhook-secret',
      XMT_CREATOR_OFFICIAL_DASHBOARD_MODE: 'existing_only',
    })).toEqual({
      clientKey: 'client-key',
      clientSecret: ' client-secret ',
      redirectUri: 'https://xmt.example/callback',
      webhookSecret: 'webhook-secret',
      officialDashboardMode: 'existing_only',
    });
  });
});
