import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSourceFiles, validateTestEntrypointClassification } from './test-entrypoint-classification.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'scripts/test-entrypoint-classification.json'), 'utf8'));
const workflowText = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
const vitestConfigText = fs.readFileSync(path.join(root, 'vitest.config.ts'), 'utf8');

const result = validateTestEntrypointClassification({
  scripts,
  manifest,
  workflowText,
  vitestConfigText,
  fileExists: (file) => fs.existsSync(path.join(root, file)),
});

assert.deepEqual(result.errors, [], `测试入口分类门禁失败：\n${result.errors.join('\n')}`);

const referencedFiles = new Set();
for (const entry of result.entries) {
  const command = scripts[entry.name];
  for (const file of listSourceFiles(command)) referencedFiles.add(file);
}

const categories = Object.entries(result.summary.categoryCounts)
  .sort(([left], [right]) => left.localeCompare(right))
  .map(([category, count]) => `${category}=${count}`)
  .join(', ');
const manualEntries = result.entries
  .filter((entry) => entry.execution?.mode === 'manual')
  .map((entry) => entry.name)
  .sort();

console.log(`测试入口分类通过：test ${result.summary.testScripts}，smoke ${result.summary.smokeScripts}；${categories}。`);
console.log(`Vitest include ${result.summary.vitestIncludedFiles} 个文件；已核对 ${referencedFiles.size} 个唯一脚本引用路径；人工/独立环境保留 ${manualEntries.length} 项。`);
console.log(`人工/独立环境类别：${[...new Set(result.entries.filter((entry) => entry.execution?.mode === 'manual').map((entry) => entry.category))].sort().join(', ')}。`);
