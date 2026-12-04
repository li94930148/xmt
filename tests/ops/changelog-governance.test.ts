import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { changelog } from '../../src/data/changelog.js';
import { recentChangelogEntries } from '../../src/data/changelog-recent.js';

test('user-facing changelog remains unique and free of implementation terms', () => {
const packageVersion = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string;
const versions = changelog.map(({ version }) => version);
const duplicates = versions.filter((version, index) => versions.indexOf(version) !== index);
const duplicateScopes = changelog.flatMap(({ version, impactScope }) => {
  const scopes = impactScope ?? [];
  return scopes.filter((scope, index) => scopes.indexOf(scope) !== index).map((scope) => `${version}: ${scope}`);
});

assert.deepEqual(duplicates, [], '每个版本号在用户更新说明中只出现一次');
assert.deepEqual(duplicateScopes, [], '同一版本的影响范围标签不能重复');
assert.equal(changelog[0]?.version, packageVersion, '当前版本应排在更新说明首位');
assert.equal(recentChangelogEntries.length, 3, '移动端只提供最近三个版本');
assert.deepEqual(
  recentChangelogEntries,
  changelog.slice(0, recentChangelogEntries.length),
  '移动端最近更新必须与完整历史的前三项完全一致',
);
const mobileMeSource = readFileSync(new URL('../../src/pages/mobile/MobileMe.tsx', import.meta.url), 'utf8');
assert.match(mobileMeSource, /import\(['"]@\/data\/changelog-recent['"]\)/, '移动端只按需加载最近更新数据');
assert.doesNotMatch(mobileMeSource, /import\(['"]@\/data\/changelog['"]\)/, '移动端不能按需下载完整更新历史');

const displayedCopy = changelog.flatMap(({ version, title, impactScope, changes }) => [
  { version, field: '标题', text: title },
  ...(impactScope ?? []).map((text) => ({ version, field: '影响范围', text })),
  ...changes.map(({ description }) => ({ version, field: '更新内容', text: description })),
]);
const implementationLanguage = /(?:\b(?:api|http|sqlite|libsql|socket\.io|express|react|hmac|aes|preload|renderer|jwt|yjs|openapi|swagger|zod|redis|vite|playwright|prosemirror|tiptap|typescript|tailwind|webgl|capacitor|keystore|cors|sql|json|vitest|oauth|creator|hooks?|ci|xhr|referer|url)\b|\b(?:payload|runtime|single-flight|requestId|condition_type|protocol_version|contract_version|collection_mode|snapshot_id|summary_json|canSync|creatorDataCenter|DouyinWorkInput|creator_content_items|douyin_works|__proto__|body-parser|upgrade-insecure-requests|no-store|safe_expand|components?|modules?)\b|\bdry[- ]?run\b|(?:^|[\s'"`])(?:src|api|deploy|data|tests?|android)\/[\w./-]+|(?:接口|载荷|信封|调用字段|协调模块|职责模块|专用模块|独立职责|移入独立(?:组件|模块)|拆入职责|组件|模块|职责拆分|协调拆分|回归合同|原生回归|测试治理|脚本桥接|备份门禁|事务回滚|SAFE_EXPAND))/i;
const technicalCopy = displayedCopy.filter(({ text }) => implementationLanguage.test(text));
assert.deepEqual(
  technicalCopy.map(({ version, field, text }) => `${version} ${field}: ${text}`),
  [],
  '面向用户的更新说明不应出现内部路径、代码字段名或开发工具术语',
);

console.log(`更新说明治理通过（${versions.length} 个版本，包含用户文案检查）`);
});
