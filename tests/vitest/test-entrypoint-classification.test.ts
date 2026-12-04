import fs from 'node:fs';
import { expect, test } from 'vitest';
import { validateTestEntrypointClassification } from '../../scripts/test-entrypoint-classification.mjs';

const root = new URL('../../', import.meta.url);
const scripts = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8')).scripts as Record<string, string>;
type Classification = {
  name: string;
  category: string;
  execution: {
    mode: string;
    job?: string;
    via?: string;
    owner?: string;
    reason?: string;
    requires?: string[];
  };
};
type ClassificationGroup = {
  id: string;
  select: { namePrefix?: string; commandPrefix?: string };
  expectedCount: number;
  expectedNameSetSha256: string;
  category: string;
  execution: Classification['execution'];
};
const manifest = JSON.parse(fs.readFileSync(new URL('scripts/test-entrypoint-classification.json', root), 'utf8')) as {
  groups: ClassificationGroup[];
  entries: Classification[];
};
const workflowText = fs.readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
const vitestConfigText = fs.readFileSync(new URL('vitest.config.ts', root), 'utf8');

function validate(overrides: Partial<Parameters<typeof validateTestEntrypointClassification>[0]> = {}) {
  return validateTestEntrypointClassification({
    scripts,
    manifest,
    workflowText,
    vitestConfigText,
    fileExists: () => true,
    ...overrides,
  });
}

test('all test and smoke commands have exactly one verified execution classification', () => {
  const result = validate({
    fileExists: (file) => fs.existsSync(new URL(file, root)),
  });

  expect(result.errors).toEqual([]);
  expect(result.summary.testScripts).toBe(344);
  expect(result.summary.smokeScripts).toBe(30);
  expect(result.summary.categoryCounts['vitest-core']).toBe(264);
  expect(result.summary.categoryCounts.browser).toBe(65);
  expect(result.summary.categoryCounts.smoke).toBe(30);
});

test('classification rejects missing, stale, and duplicate script entries', () => {
  const missing = {
    ...manifest,
    entries: manifest.entries.filter((entry) => entry.name !== 'test:coverage'),
  };
  expect(validate({ manifest: missing }).errors.join('\n')).toContain('unclassified scripts: test:coverage');

  const stale = {
    ...manifest,
    entries: [...manifest.entries, { ...manifest.entries[0], name: 'test:removed-command' }],
  };
  expect(validate({ manifest: stale }).errors.join('\n')).toContain('stale classifications: test:removed-command');

  const duplicate = {
    ...manifest,
    entries: [...manifest.entries, manifest.entries[0]],
  };
  expect(validate({ manifest: duplicate }).errors.join('\n')).toContain(`duplicate classifications: ${manifest.entries[0].name}`);
});

test('group selectors require the exact reviewed script-name set', () => {
  const changedScripts = { ...scripts };
  const removed = Object.entries(changedScripts).find(([name, command]) =>
    name.startsWith('test:') && command.startsWith('tsx tests/browser/'),
  );
  expect(removed).toBeDefined();
  delete changedScripts[removed![0]];
  changedScripts['test:browser-new'] = 'tsx tests/browser/new-spec.spec.ts';

  expect(validate({ scripts: changedScripts }).errors.join('\n')).toContain('browser-specs: matching script names changed');
});

test('workflow owners must execute their declared command in the named job', () => {
  const invalid = structuredClone(manifest);
  const coverage = invalid.entries.find((entry) => entry.name === 'test:coverage');
  coverage.execution.job = 'missing-job';

  expect(validate({ manifest: invalid }).errors.join('\n')).toContain('workflow job does not exist: missing-job');
});

test('Vitest core aliases must point only at files in the unified include', () => {
  const alias = Object.entries(scripts).find(([name, command]) =>
    name.startsWith('test:') && command.startsWith('vitest run --config vitest.config.ts') && /(?:tests|scripts)\//.test(command),
  );
  expect(alias).toBeDefined();
  const targetFile = alias![1].match(/(?:tests|scripts)\/[\w./-]+\.(?:tsx|mts|cts|mjs|cjs|ts|js)/)?.[0];
  expect(targetFile).toBeDefined();
  const invalidConfig = vitestConfigText.replace(`"${targetFile}"`, '');

  expect(validate({ vitestConfigText: invalidConfig }).errors.join('\n')).toContain(`Vitest target is outside vitest.config.ts include: ${targetFile}`);
});

test('aggregate scripts recursively resolve and reject dependency cycles', () => {
  const cycleScripts = {
    'test:cycle-a': 'npm run test:cycle-b',
    'test:cycle-b': 'npm run test:cycle-a',
  };
  const cycleManifest = {
    groups: [],
    entries: [
      { name: 'test:cycle-a', category: 'aggregate', execution: { mode: 'local', owner: 'developer', reason: 'fixture', requires: ['Node.js'] } },
      { name: 'test:cycle-b', category: 'aggregate', execution: { mode: 'local', owner: 'developer', reason: 'fixture', requires: ['Node.js'] } },
    ],
  };
  const result = validate({ scripts: cycleScripts, manifest: cycleManifest });

  expect(result.errors.join('\n')).toContain('aggregate dependency cycle: test:cycle-a -> test:cycle-b -> test:cycle-a');
});

test('manual and local classifications require an owner, reason, and prerequisites', () => {
  const invalid = structuredClone(manifest);
  const smoke = invalid.groups.find((group) => group.id === 'operator-smoke-suite');
  smoke.execution.requires = [];

  expect(validate({ manifest: invalid }).errors.join('\n')).toContain('manual execution requires at least one prerequisite');
});
