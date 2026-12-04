export type DouyinRuntimeConfig = {
  clientKey: string;
  clientSecret: string;
  redirectUri: string;
  webhookSecret: string;
  officialDashboardMode: string | undefined;
};

/** Read Douyin API credentials and dashboard policy from one environment object. */
export function readDouyinRuntimeConfig(env: NodeJS.ProcessEnv = process.env): DouyinRuntimeConfig {
  return {
    clientKey: env.DOUYIN_CLIENT_KEY || '',
    clientSecret: env.DOUYIN_CLIENT_SECRET || '',
    redirectUri: env.DOUYIN_REDIRECT_URI || '',
    webhookSecret: env.DOUYIN_WEBHOOK_SECRET || '',
    officialDashboardMode: env.XMT_CREATOR_OFFICIAL_DASHBOARD_MODE,
  };
}
