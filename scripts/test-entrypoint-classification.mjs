import { createHash } from 'node:crypto';

const SCRIPT_PREFIXES = ['test:', 'smoke:'];
const SOURCE_FILE_PATTERN = /(?:tests|scripts)\/[\w./-]+\.(?:tsx|mts|cts|mjs|cjs|ts|js)(?=$|[\s"'?])/g;
const VITEST_FILE_PATTERN = /["']((?:tests|scripts)\/[\w./-]+\.(?:tsx|mts|cts|mjs|cjs|ts|js))["']/g;
const ALLOWED_CATEGORIES = new Set([
  'aggregate',
  'agent-package',
  'artifact',
  'browser',
  'governance',
  'integration',
  'smoke',
  'vitest-core',
  'vitest-runner',
]);

function isScopedScriptName(name) {
  return SCRIPT_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function listSourceFiles(command) {
  return [...command.matchAll(SOURCE_FILE_PATTERN)].map((match) => match[0]);
}

function listRootScriptDependencies(command) {
  return [...command.matchAll(/\bnpm run\s+((?:test|smoke):[\w:-]+)/g)].map((match) => match[1]);
}

function getVitestFiles(configText) {
  const includeMatch = configText.match(/test:\s*\{\s*include:\s*\[([\s\S]*?)\n\s*\],\s*environment:/);
  if (!includeMatch) return new Set();
  return new Set([...includeMatch[1].matchAll(VITEST_FILE_PATTERN)].map((match) => match[1]));
}

function getWorkflowJobBlock(workflowText, jobName) {
  const escapedJob = jobName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const header = new RegExp(`^  ${escapedJob}:\\s*$`, 'm').exec(workflowText);
  if (!header) return null;

  const contentStart = header.index + header[0].length;
  const remainder = workflowText.slice(contentStart);
  const nextJob = /^  [A-Za-z0-9_-]+:\s*$/m.exec(remainder);
  return remainder.slice(0, nextJob ? nextJob.index : remainder.length);
}

function expandManifest(manifest, scripts) {
  const errors = [];
  const entries = [];
  const expectedNames = Object.keys(scripts).filter(isScopedScriptName).sort();
  const matchedByGroup = new Map();

  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.groups) || !Array.isArray(manifest.entries)) {
    return { entries, expectedNames, errors: ['manifest must contain groups and entries arrays'] };
  }

  for (const group of manifest.groups) {
    if (!group || typeof group.id !== 'string' || typeof group.select !== 'object' || !group.select) {
      errors.push('every classification group requires an id and selector');
      continue;
    }
    const matches = expectedNames.filter((name) => {
      const command = scripts[name];
      return (!group.select.namePrefix || name.startsWith(group.select.namePrefix))
        && (!group.select.commandPrefix || command.startsWith(group.select.commandPrefix));
    });
    if (Number.isInteger(group.expectedCount) && matches.length !== group.expectedCount) {
      errors.push(`${group.id}: expected ${group.expectedCount} matching scripts, found ${matches.length}`);
    }
    if (typeof group.expectedNameSetSha256 !== 'string') {
      errors.push(`${group.id}: expectedNameSetSha256 is required for exact group membership`);
    } else {
      const actualNameSetSha256 = createHash('sha256').update([...matches].sort().join('\n')).digest('hex');
      if (actualNameSetSha256 !== group.expectedNameSetSha256) {
        errors.push(`${group.id}: matching script names changed; review and update the exact membership fingerprint`);
      }
    }
    for (const name of matches) {
      matchedByGroup.set(name, [...(matchedByGroup.get(name) ?? []), group.id]);
      entries.push({
        name,
        category: group.category,
        execution: structuredClone(group.execution),
        group: group.id,
      });
    }
  }

  for (const entry of manifest.entries) {
    if (!entry || typeof entry.name !== 'string') {
      errors.push('explicit manifest entry is missing a string name');
      continue;
    }
    entries.push(entry);
  }

  for (const [name, groupIds] of matchedByGroup) {
    if (groupIds.length > 1) errors.push(`${name}: matched multiple classification groups: ${groupIds.join(', ')}`);
  }

  return { entries, expectedNames, errors };
}

export function validateTestEntrypointClassification({
  scripts,
  manifest,
  workflowText,
  vitestConfigText,
  fileExists = () => true,
}) {
  const expanded = expandManifest(manifest, scripts);
  const errors = [...expanded.errors];
  const { expectedNames, entries } = expanded;
  const entryCounts = new Map();

  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string') continue;
    entryCounts.set(entry.name, (entryCounts.get(entry.name) ?? 0) + 1);
  }

  const duplicateNames = [...entryCounts]
    .filter(([, count]) => count > 1)
    .map(([name]) => name)
    .sort();
  if (duplicateNames.length) errors.push(`duplicate classifications: ${duplicateNames.join(', ')}`);

  const entryNames = [...entryCounts.keys()].sort();
  const missingNames = expectedNames.filter((name) => !entryCounts.has(name));
  const unexpectedNames = entryNames.filter((name) => !expectedNames.includes(name));
  if (missingNames.length) errors.push(`unclassified scripts: ${missingNames.join(', ')}`);
  if (unexpectedNames.length) errors.push(`stale classifications: ${unexpectedNames.join(', ')}`);

  const entriesByName = new Map(entries.map((entry) => [entry?.name, entry]));
  const includedFiles = getVitestFiles(vitestConfigText);

  for (const name of expectedNames) {
    const entry = entriesByName.get(name);
    const command = scripts[name];
    if (!entry || typeof command !== 'string') continue;

    if (!ALLOWED_CATEGORIES.has(entry.category)) {
      errors.push(`${name}: unknown category ${String(entry.category)}`);
      continue;
    }

    for (const file of listSourceFiles(command)) {
      if (!fileExists(file)) errors.push(`${name}: referenced file does not exist: ${file}`);
    }

    const execution = entry.execution;
    if (!execution || typeof execution !== 'object') {
      errors.push(`${name}: execution owner is required`);
      continue;
    }

    if (execution.mode === 'manual' || execution.mode === 'local') {
      if (typeof execution.owner !== 'string' || !execution.owner.trim()) {
        errors.push(`${name}: ${execution.mode} execution requires an owner`);
      }
      if (typeof execution.reason !== 'string' || !execution.reason.trim()) {
        errors.push(`${name}: ${execution.mode} execution requires a reason`);
      }
      if (!Array.isArray(execution.requires) || !execution.requires.some((item) => typeof item === 'string' && item.trim())) {
        errors.push(`${name}: ${execution.mode} execution requires at least one prerequisite`);
      }
    } else if (execution.mode === 'workflow') {
      if (typeof execution.job !== 'string' || !execution.job.trim()) {
        errors.push(`${name}: workflow execution requires a job owner`);
      } else if (typeof execution.via !== 'string' || !execution.via.trim()) {
        errors.push(`${name}: workflow execution requires a command owner`);
      } else {
        const jobBlock = getWorkflowJobBlock(workflowText, execution.job);
        const escapedVia = execution.via.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!jobBlock) {
          errors.push(`${name}: workflow job does not exist: ${execution.job}`);
        } else if (!new RegExp(`- run:\\s*npm run\\s+${escapedVia}(?:\\s|$)`).test(jobBlock)) {
          errors.push(`${name}: ${execution.job} does not run npm run ${execution.via}`);
        }
      }
    } else {
      errors.push(`${name}: execution mode must be workflow, local, or manual`);
    }

    const dependencies = listRootScriptDependencies(command);
    for (const dependency of dependencies) {
      if (!Object.hasOwn(scripts, dependency)) errors.push(`${name}: npm run target does not exist: ${dependency}`);
    }

    if (entry.category === 'vitest-core') {
      if (!command.startsWith('vitest run --config vitest.config.ts')) {
        errors.push(`${name}: vitest-core must invoke the shared Vitest config directly`);
      }
      if (execution.mode !== 'workflow' || execution.job !== 'core-security-contract' || execution.via !== 'test:coverage') {
        errors.push(`${name}: vitest-core must be covered through core-security-contract/test:coverage`);
      }
      for (const file of listSourceFiles(command)) {
        if (!includedFiles.has(file)) errors.push(`${name}: Vitest target is outside vitest.config.ts include: ${file}`);
        if (file.startsWith('tests/browser/')) errors.push(`${name}: browser specs must not be assigned to core Vitest`);
      }
    }

    if (entry.category === 'vitest-runner') {
      if (name !== 'test:coverage' || !command.includes('vitest.mjs run --config vitest.config.ts --coverage')) {
        errors.push(`${name}: vitest-runner must be the coverage runner`);
      }
      if (execution.mode !== 'workflow' || execution.job !== 'core-security-contract' || execution.via !== name) {
        errors.push(`${name}: coverage runner must be executed directly by core-security-contract`);
      }
      if (!/autoAttachSubprocess:\s*true/.test(vitestConfigText)) {
        errors.push(`${name}: subprocess coverage collection is not enabled`);
      }
      if (!/thresholds:\s*\{/.test(vitestConfigText)) {
        errors.push(`${name}: coverage thresholds are not configured`);
      }
    }

    if (entry.category === 'governance') {
      if (name !== 'test:entrypoints' || !command.includes('scripts/check-test-entrypoints.mjs')) {
        errors.push(`${name}: governance must point at the test entrypoint checker`);
      }
      if (execution.mode !== 'workflow' || execution.job !== 'fast-gate' || execution.via !== name) {
        errors.push(`${name}: governance checker must run in fast-gate`);
      }
    }

    if (entry.category === 'browser') {
      if (execution.mode === 'workflow' && execution.job === 'core-security-contract') {
        errors.push(`${name}: browser tests must not be assigned to core-security-contract`);
      }
      if (listSourceFiles(command).some((file) => includedFiles.has(file))) {
        errors.push(`${name}: browser test files must remain outside Vitest core include`);
      }
    }

    if (entry.category === 'aggregate' && dependencies.length === 0) {
      errors.push(`${name}: aggregate must reference at least one root npm script`);
    }
    if (entry.category !== 'aggregate' && dependencies.length > 0) {
      errors.push(`${name}: npm run dependencies require aggregate classification`);
    }
  }

  const visiting = new Set();
  const visited = new Set();
  const expandedLeaves = new Map();
  function expand(name, chain = []) {
    if (visiting.has(name)) {
      errors.push(`aggregate dependency cycle: ${[...chain, name].join(' -> ')}`);
      return [];
    }
    if (visited.has(name)) return expandedLeaves.get(name) ?? [name];

    const command = scripts[name];
    if (typeof command !== 'string') return [];
    const dependencies = listRootScriptDependencies(command);
    if (!dependencies.length) {
      visiting.delete(name);
      visited.add(name);
      expandedLeaves.set(name, [name]);
      return [name];
    }

    visiting.add(name);
    const leaves = dependencies.flatMap((dependency) => expand(dependency, [...chain, name]));
    visiting.delete(name);
    visited.add(name);
    expandedLeaves.set(name, leaves);

    const entry = entriesByName.get(name);
    if (entry?.category === 'aggregate') {
      const nonCoreLeaves = leaves.filter((leaf) => entriesByName.get(leaf)?.category !== 'vitest-core');
      if (nonCoreLeaves.length) errors.push(`${name}: aggregate leaves must resolve to classified core Vitest entries: ${[...new Set(nonCoreLeaves)].join(', ')}`);
    }
    return leaves;
  }

  for (const name of expectedNames) {
    if (listRootScriptDependencies(scripts[name]).length) expand(name);
  }

  const categoryCounts = {};
  let manualCount = 0;
  for (const entry of entries) {
    categoryCounts[entry.category] = (categoryCounts[entry.category] ?? 0) + 1;
    if (entry.execution?.mode === 'manual') manualCount += 1;
  }

  return {
    errors: [...new Set(errors)],
    entries,
    summary: {
      testScripts: expectedNames.filter((name) => name.startsWith('test:')).length,
      smokeScripts: expectedNames.filter((name) => name.startsWith('smoke:')).length,
      categoryCounts,
      manualCount,
      vitestIncludedFiles: includedFiles.size,
      aggregateLeaves: Object.fromEntries([...expandedLeaves].filter(([name]) => listRootScriptDependencies(scripts[name]).length)),
    },
  };
}

export { getVitestFiles, listRootScriptDependencies, listSourceFiles };
