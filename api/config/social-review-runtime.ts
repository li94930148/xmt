export type SocialReviewRuntimeConfig = {
  browserProfileRoot: string;
  chromeExecutablePath: string;
  creatorCdpUrl: string;
  collectHeadless: boolean;
  ingestionSchedulerEnabled: boolean;
  credentialSecret: string;
  creatorCenterUrl: string;
};

/** Resolve social-review browser and credential settings without changing legacy defaults. */
export function readSocialReviewRuntimeConfig(env: NodeJS.ProcessEnv = process.env): SocialReviewRuntimeConfig {
  return {
    browserProfileRoot: env.SOCIAL_REVIEW_BROWSER_ROOT || '/data/social-review/browser',
    chromeExecutablePath: env.CHROME_EXECUTABLE_PATH || '/usr/bin/google-chrome',
    creatorCdpUrl: env.CREATOR_CDP_URL || 'http://127.0.0.1:9222',
    collectHeadless: env.SOCIAL_COLLECT_HEADLESS !== 'false',
    ingestionSchedulerEnabled: env.SOCIAL_INGESTION_SCHEDULER_ENABLED === 'true',
    credentialSecret: env.SOCIAL_CREDENTIAL_SECRET || '',
    creatorCenterUrl: env.DOUYIN_CREATOR_CENTER_URL || 'https://creator.douyin.com/',
  };
}
