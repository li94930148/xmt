import { authenticate } from '../middleware/auth';
import { createAsyncRouter } from '../middleware/async-router';
import { noStoreResponse } from '../middleware/no-store';
import { requirePermission } from '../middleware/permissions';
import { beijingNow, execute, queryOne, runInTransaction, type TransactionContext } from '../database/utils';
import { appVersion } from '../config/index.js';
import { sendSafeServerError, sendSuccess } from '../utils/response';

const router = createAsyncRouter();

type LoginLayoutMode = 'style1' | 'style2' | 'style3';
type ThemeMode = 'light' | 'dark';

type ManagedSystemSettings = {
  system: {
    name: string;
    browserTitle: string;
    description: string;
    icon: string;
    defaultTheme: ThemeMode;
  };
  branding: {
    brandName: string;
    logo: string;
    brandDescription: string;
  };
  login: {
    layout: LoginLayoutMode;
    welcomeTitle: string;
    welcomeMessage: string;
  };
};

const SETTINGS_META_KEY = 'system_settings';

const defaultSettings: ManagedSystemSettings = {
  system: {
    name: '新媒体协作管理系统',
    browserTitle: '新媒体协作管理系统',
    description: '统一管理选题、创作、拍摄、发布与复盘流程。',
    icon: '新',
    defaultTheme: 'dark',
  },
  branding: {
    brandName: '新媒体协作管理系统',
    logo: '',
    brandDescription: '让团队在同一套流程里协作、追踪和复盘内容生产。',
  },
  login: {
    layout: 'style1',
    welcomeTitle: '欢迎回来',
    welcomeMessage: '请输入账号密码登录系统',
  },
};

function sanitizeString(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function normalizeSettings(input: unknown): ManagedSystemSettings {
  const source = (input && typeof input === 'object' ? input : {}) as Partial<ManagedSystemSettings>;
  const system = (source.system && typeof source.system === 'object'
    ? source.system
    : {}) as Partial<ManagedSystemSettings['system']>;
  const branding = (source.branding && typeof source.branding === 'object'
    ? source.branding
    : {}) as Partial<ManagedSystemSettings['branding']>;
  const login = (source.login && typeof source.login === 'object'
    ? source.login
    : {}) as Partial<ManagedSystemSettings['login']>;
  const layout = login.layout === 'style2' || login.layout === 'style3' ? login.layout : 'style1';

  return {
    system: {
      name: sanitizeString(system.name, defaultSettings.system.name),
      browserTitle: sanitizeString(system.browserTitle, defaultSettings.system.browserTitle),
      description: sanitizeString(system.description, defaultSettings.system.description),
      icon: sanitizeString(system.icon, defaultSettings.system.icon),
      defaultTheme: system.defaultTheme === 'light' ? 'light' : 'dark',
    },
    branding: {
      brandName: sanitizeString(branding.brandName, defaultSettings.branding.brandName),
      logo: typeof branding.logo === 'string' ? branding.logo : defaultSettings.branding.logo,
      brandDescription: sanitizeString(
        branding.brandDescription,
        defaultSettings.branding.brandDescription,
      ),
    },
    login: {
      layout,
      welcomeTitle: sanitizeString(login.welcomeTitle, defaultSettings.login.welcomeTitle),
      welcomeMessage: sanitizeString(login.welcomeMessage, defaultSettings.login.welcomeMessage),
    },
  };
}

type SettingsTransaction = Pick<TransactionContext, 'queryOne' | 'execute'>;

async function loadSettings(transaction?: SettingsTransaction) {
  const record = transaction
    ? await transaction.queryOne<{ value: string }>(
        `SELECT value FROM app_meta WHERE key = ?`,
        [SETTINGS_META_KEY],
      )
    : await queryOne<{ value: string }>(
        `SELECT value FROM app_meta WHERE key = ?`,
        [SETTINGS_META_KEY],
      );

  if (!record?.value) {
    return defaultSettings;
  }

  try {
    return normalizeSettings(JSON.parse(record.value));
  } catch {
    // A malformed legacy setting is treated as missing configuration and falls back to defaults.
    return defaultSettings;
  }
}

async function saveSettings(settings: ManagedSystemSettings, transaction?: SettingsTransaction) {
  const write = transaction ? transaction.execute.bind(transaction) : execute;
  const now = beijingNow();
  await write(
    `INSERT INTO app_meta (key, value, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       created_at = excluded.created_at`,
    [SETTINGS_META_KEY, JSON.stringify(settings), now],
  );
}

router.get('/public', async (_req, res) => {
  try {
    return sendSuccess(res, await loadSettings());
  } catch (error) {
    return sendSafeServerError(res, '获取公开系统设置失败', 'system-settings.public.read', error);
  }
});

router.get('/', noStoreResponse, authenticate, requirePermission('system:settings'), async (_req, res) => {
  try {
    return sendSuccess(res, { ...(await loadSettings()), version: appVersion });
  } catch (error) {
    return sendSafeServerError(res, '获取系统设置失败', 'system-settings.read', error);
  }
});

router.put('/', authenticate, requirePermission('system:settings'), async (req, res) => {
  try {
    // Acquire the write transaction before reading so concurrent section patches merge on the latest settings.
    const next = await runInTransaction(async (transaction) => {
      const current = await loadSettings(transaction);
      const merged = normalizeSettings({
        system: { ...current.system, ...(req.body?.system ?? {}) },
        branding: { ...current.branding, ...(req.body?.branding ?? {}) },
        login: { ...current.login, ...(req.body?.login ?? {}) },
      });

      await saveSettings(merged, transaction);
      return merged;
    });

    return sendSuccess(res, { ...next, version: appVersion });
  } catch (error) {
    return sendSafeServerError(res, '保存系统设置失败', 'system-settings.update', error);
  }
});

export default router;
