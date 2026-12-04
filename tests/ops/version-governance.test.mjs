import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { assessVersionGovernance } from '../../scripts/version-governance.mjs';
const sources = {
  'docs/SYSTEM_VERSION.md': '# XMT v2.18.2', 'docs/SYSTEM_UPDATE.md': '# v2.18.2', 'docs/系统更新说明.md': '# v2.18.2', 'README.md': '# v2.18.2', 'CHANGELOG.md': '# v2.18.2', 'docs/CHANGELOG.md': '# v2.18.2',
  'src/data/latest-changelog-entry.ts': "{ version: '2.18.2' }", 'src/data/changelog.ts': 'recentChangelogEntries', 'src/data/changelog-recent.ts': 'latestChangelogEntry',
  'api/config/index.ts': "path.resolve(configDirectory, '..', '..', 'package.json')",
  'api/app.ts': "from './config/index.js'\nversion: appVersion",
  'api/routes/system-settings.ts': "from '../config/index.js'\nversion: appVersion",
  'vite.config.ts': 'packageJson.version',
};
const input = (overrides = {}) => ({ version: '2.18.2', lock: { version: '2.18.2', packages: { '': { version: '2.18.2' } } }, read: (file) => overrides[file] ?? sources[file] });
const projectRoot = new URL('../../', import.meta.url);
const readProjectFile = (file) => readFileSync(new URL(file, projectRoot), 'utf8');

describe('version governance', () => {
  test('accepts synchronized version sources', () => {
    expect(assessVersionGovernance(input())).toEqual([]);
  });

  test.each([
    ['system version document', input({ 'docs/SYSTEM_VERSION.md': '# XMT v2.18.1' })],
    ['lockfile version', { ...input(), lock: { version: '2.18.1', packages: { '': { version: '2.18.1' } } } }],
    ['API app source', input({ 'api/app.ts': 'version: APP_VERSION' })],
    ['system settings route source', input({ 'api/routes/system-settings.ts': "from '../config/index.js'\nversion: APP_VERSION" })],
    ['latest UI summary', input({ 'src/data/latest-changelog-entry.ts': "{ version: '2.18.1' }" })],
  ])('rejects a mismatched %s', (_label, source) => {
    expect(assessVersionGovernance(source).length).toBeGreaterThan(0);
  });

  test('keeps active Markdown and UI release histories synchronized', () => {
    const packageVersion = JSON.parse(readProjectFile('package.json')).version;
    const currentMajor = Number(packageVersion.split('.')[0]);
    const activeVersion = (version) => Number(version.split('.')[0]) >= currentMajor - 1;
    const markdownVersions = [...readProjectFile('CHANGELOG.md').matchAll(/^## v?(\d+\.\d+\.\d+)/gm)].map((match) => match[1]);
    const uiArchiveVersions = ['src/data/changelog.ts', 'src/data/changelog-recent.ts']
      .flatMap((file) => [...readProjectFile(file).matchAll(/version:\s*'(\d+\.\d+\.\d+)'/g)].map((match) => match[1]));
    const latestUiVersion = readProjectFile('src/data/latest-changelog-entry.ts').match(/version:\s*'(\d+\.\d+\.\d+)'/)?.[1];
    const activeMarkdown = markdownVersions.filter(activeVersion);
    const activeUi = [...uiArchiveVersions, latestUiVersion].filter((version) => version && activeVersion(version));
    expect(activeMarkdown.length).toBe(new Set(activeMarkdown).size);
    expect(activeUi.length).toBe(new Set(activeUi).size);
    expect([...new Set(activeUi)].sort()).toEqual([...new Set(activeMarkdown)].sort());
    expect(latestUiVersion).toBe(packageVersion);
  });

  test('the update notification loads only the current summary at startup', () => {
    const updateNotice = readProjectFile('src/components/UpdateNotification.tsx');
    expect(updateNotice).toMatch(/data\/latest-changelog-entry/);
    expect(updateNotice).not.toMatch(/from ['"][^'"]*data\/changelog['"]/);
  });
});
