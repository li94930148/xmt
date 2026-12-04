import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { API_ENVIRONMENT_VARIABLES } from '../../api/config/environment-manifest.js';
import { inspectRuntimeEnvironment, loadRuntimeEnvironment } from '../../api/config/runtime-env-loader.js';
import { describe, it } from 'vitest';

describe('runtime environment loader', () => {
  it('loads secured environment files and rejects unsafe or missing files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-runtime-env-'));
    try {
      const envFile = path.join(dir, 'production.env');
      fs.writeFileSync(envFile, [
        'NODE_ENV=production',
        'XMT_MOBILE_AUTH_ENABLED=true',
        'XMT_MOBILE_AUTH_APPROVED=true',
        'XMT_MOBILE_AUTH_ALLOWLIST_USER_IDS=42',
        'ALLOWED_ORIGINS=https://lanyaomedia.com,http://localhost,https://localhost',
        'XMT_AUTH_REFRESH_PEPPER=not-printed',
        'XMT_CREATOR_OFFICIAL_DASHBOARD_MODE=existing_only',
      ].join('\n'), { mode: 0o600 });

      const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', XMT_RUNTIME_ENV_FILE: envFile, XMT_MOBILE_AUTH_ENABLED: 'false' };
      const loaded = loadRuntimeEnvironment(env);
      assert.equal(loaded.source, 'runtime_env_file');
      assert.equal(env.XMT_MOBILE_AUTH_ENABLED, 'true');
      assert.equal(env.XMT_MOBILE_AUTH_ALLOWLIST_USER_IDS, '42');
      assert.equal(env.XMT_CREATOR_OFFICIAL_DASHBOARD_MODE, 'existing_only');
      assert.equal(inspectRuntimeEnvironment(env).source, 'runtime_env_file');

      const insecure = path.join(dir, 'insecure.env');
      fs.writeFileSync(insecure, 'NODE_ENV=production\n', { mode: 0o666 });
      fs.chmodSync(insecure, 0o666);
      assert.throws(() => loadRuntimeEnvironment({ NODE_ENV: 'production', XMT_RUNTIME_ENV_FILE: insecure }), /must not be group\/world writable/);
      assert.throws(() => loadRuntimeEnvironment({ NODE_ENV: 'production', XMT_RUNTIME_ENV_FILE: path.join(dir, 'missing.env') }), /not readable/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('documents every API environment variable and keeps direct process access in api/config', () => {
    const apiRoot = new URL('../../api/', import.meta.url);
    const apiDirectory = fs.realpathSync(apiRoot);
    const sourceFiles: string[] = [];
    const visit = (directory: string) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) visit(fullPath);
        else if (entry.isFile() && fullPath.endsWith('.ts')) sourceFiles.push(fullPath);
      }
    };
    visit(apiDirectory);

    const referenced = new Set<string>();
    const processEnvOutsideConfig: string[] = [];
    for (const file of sourceFiles) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) referenced.add(match[1]);
      const relative = path.relative(apiDirectory, file).split(path.sep).join('/');
      if (!relative.startsWith('config/') && source.includes('process.env')) processEnvOutsideConfig.push(relative);
    }

    const example = fs.readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
    const documented = new Set([...example.matchAll(/^\s*#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1]));
    const manifest = new Set<string>(API_ENVIRONMENT_VARIABLES);
    assert.deepEqual([...referenced].filter((name) => !manifest.has(name)).sort(), []);
    assert.deepEqual([...manifest].filter((name) => !documented.has(name)).sort(), []);
    assert.deepEqual(processEnvOutsideConfig, []);
  });

  it('accepts legacy aliases from protected runtime files and warns with preferred names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmt-runtime-env-alias-'));
    const originalWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: Parameters<typeof console.warn>) => warnings.push(String(args[0]));
    try {
      const envFile = path.join(dir, 'legacy.env');
      fs.writeFileSync(envFile, [
        'CORS_ORIGINS=https://legacy.example',
        'DATABASE_PATH=/srv/xmt/legacy.db',
        'DATABASE_URL=file:/srv/xmt/url.db',
        'BACKUP_DIR=/srv/backup/xmt',
      ].join('\n'), { mode: 0o600 });
      const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', XMT_RUNTIME_ENV_FILE: envFile };
      loadRuntimeEnvironment(env);
      assert.equal(env.DATABASE_PATH, '/srv/xmt/legacy.db');
      assert.deepEqual(warnings, [
        '[RuntimeEnv] CORS_ORIGINS is deprecated; use ALLOWED_ORIGINS.',
        '[RuntimeEnv] DATABASE_PATH is deprecated; use XMT_DB_PATH.',
        '[RuntimeEnv] DATABASE_URL is deprecated; use XMT_DB_PATH.',
        '[RuntimeEnv] BACKUP_DIR is deprecated; use XMT_SCHEDULED_BACKUP_DIR.',
      ]);
    } finally {
      console.warn = originalWarn;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
