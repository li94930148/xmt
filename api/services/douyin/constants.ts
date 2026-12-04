import { readDouyinRuntimeConfig } from '../../config/douyin-runtime.js';

export const DOUYIN_OAUTH_AUTHORIZE_URL = 'https://open.douyin.com/platform/oauth/connect/';
export const DOUYIN_OAUTH_TOKEN_URL = 'https://open.douyin.com/oauth/access_token/';
export const DEFAULT_DOUYIN_SCOPES = ['user_info'];
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export function getDouyinConfig() {
  const config = readDouyinRuntimeConfig();
  return {
    clientKey: config.clientKey,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    webhookSecret: config.webhookSecret,
  };
}
