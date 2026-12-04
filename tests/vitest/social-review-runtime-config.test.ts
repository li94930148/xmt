import { describe, expect, it } from 'vitest';
import { readSocialReviewRuntimeConfig } from '../../api/config/social-review-runtime.js';

describe('social-review runtime configuration', () => {
  it('keeps production browser and collection defaults', () => {
    expect(readSocialReviewRuntimeConfig({})).toEqual({
      browserProfileRoot: '/data/social-review/browser',
      chromeExecutablePath: '/usr/bin/google-chrome',
      creatorCdpUrl: 'http://127.0.0.1:9222',
      collectHeadless: true,
      ingestionSchedulerEnabled: false,
      credentialSecret: '',
      creatorCenterUrl: 'https://creator.douyin.com/',
    });
  });

  it('uses configured browser paths, secret, URL, and exact feature-switch values', () => {
    expect(readSocialReviewRuntimeConfig({
      SOCIAL_REVIEW_BROWSER_ROOT: '/srv/social-review/profile',
      CHROME_EXECUTABLE_PATH: '/usr/bin/chromium',
      CREATOR_CDP_URL: 'http://127.0.0.1:9333',
      SOCIAL_COLLECT_HEADLESS: 'false',
      SOCIAL_INGESTION_SCHEDULER_ENABLED: 'true',
      SOCIAL_CREDENTIAL_SECRET: ' credential secret ',
      DOUYIN_CREATOR_CENTER_URL: 'https://creator.example/',
    })).toEqual({
      browserProfileRoot: '/srv/social-review/profile',
      chromeExecutablePath: '/usr/bin/chromium',
      creatorCdpUrl: 'http://127.0.0.1:9333',
      collectHeadless: false,
      ingestionSchedulerEnabled: true,
      credentialSecret: ' credential secret ',
      creatorCenterUrl: 'https://creator.example/',
    });
  });

  it('retains empty-string fallback behavior', () => {
    expect(readSocialReviewRuntimeConfig({
      SOCIAL_REVIEW_BROWSER_ROOT: '',
      CHROME_EXECUTABLE_PATH: '',
      CREATOR_CDP_URL: '',
      DOUYIN_CREATOR_CENTER_URL: '',
    })).toMatchObject({
      browserProfileRoot: '/data/social-review/browser',
      chromeExecutablePath: '/usr/bin/google-chrome',
      creatorCdpUrl: 'http://127.0.0.1:9222',
      creatorCenterUrl: 'https://creator.douyin.com/',
    });
  });
});
