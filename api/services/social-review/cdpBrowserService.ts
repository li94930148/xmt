import type { Browser, BrowserContext, Page } from 'playwright';
import { readSocialReviewRuntimeConfig } from '../../config/social-review-runtime.js';
export async function connectCreatorCdp(): Promise<{ browser: Browser; context: BrowserContext; page: Page }> {
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(readSocialReviewRuntimeConfig().creatorCdpUrl);
  const context = browser.contexts()[0]; const page = context?.pages().find((item) => item.url().includes('creator.douyin.com'));
  if (!context || !page) { await browser.close(); throw new Error('未发现已登录的抖音创作者中心页面'); }
  return { browser, context, page };
}
