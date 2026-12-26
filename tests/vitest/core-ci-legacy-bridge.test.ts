import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const coreCiScripts = [
];

test('core CI no longer needs legacy script bridge entries', () => {
  expect(coreCiScripts).toEqual([]);
});

test('native Vitest aliases are not executed again through the legacy bridge', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const nestedVitestAliases = coreCiScripts.filter((script) =>
    packageJson.scripts[script]?.startsWith('vitest run --config vitest.config.ts'));
  expect(nestedVitestAliases).toEqual([]);
});

test('every core CI test command is covered by the unified Vitest runner', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const start = workflow.indexOf('  core-security-contract:');
  const rest = workflow.slice(start + '  core-security-contract:'.length);
  const nextJob = /^[ ]{2}[A-Za-z0-9_-]+:\s*$/m.exec(rest);
  const end = nextJob ? start + '  core-security-contract:'.length + nextJob.index : workflow.length;
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);

  const job = workflow.slice(start, end);
  const includedVitestFiles = new Set(
    [...readFileSync(new URL('../../vitest.config.ts', import.meta.url), 'utf8').matchAll(/"((?:tests|scripts)\/[\w./-]+\.(?:[cm]?[jt]s|tsx))"/g)]
      .map(([, file]) => file),
  );
  const workflowScripts = [...job.matchAll(/- run: npm run ([^\s]+)/g)].map(([, name]) => name);
  const integrityLeaves = [...(packageJson.scripts['test:integrity'] ?? '').matchAll(/npm run (test:[\w:-]+)/g)]
    .map(([, name]) => name);
  const requiredScripts = [...new Set([...workflowScripts, ...integrityLeaves])];
  const uncoveredScripts = requiredScripts.filter((name) => {
    if (name === 'test:ci' || coreCiScripts.includes(name)) return false;
    const command = packageJson.scripts[name] ?? '';
    if (
      name === 'test:coverage' &&
      command.startsWith('node --experimental-transform-types ./node_modules/vitest/vitest.mjs run --config vitest.config.ts --coverage')
    ) return false;
    if (!command.startsWith('vitest run --config vitest.config.ts')) return true;
    const files = [...command.matchAll(/(?:tests|scripts)\/[\w./-]+\.(?:[cm]?[jt]s|tsx)/g)].map(([file]) => file);
    return files.some((file) => !includedVitestFiles.has(file));
  });

  expect(uncoveredScripts).toEqual([]);
});

export { coreCiScripts };
