import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { withSanitizedTestEnvironment } from '../helpers/sanitized-test-environment.js';

test('bootstrap seed security runs its isolated process matrix without exposing credentials', async () =>
  withSanitizedTestEnvironment(() => {
    const directory = path.dirname(fileURLToPath(import.meta.url));
    const projectRoot = path.resolve(directory, '../..');
    const testFile = path.join(directory, 'bootstrap-seed-security.test.ts');
    const tsxCli = path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs');
    const child = spawnSync(process.execPath, [tsxCli, testFile], {
      env: process.env,
      encoding: 'utf8',
      timeout: 240_000,
    });

    assert.equal(child.error, undefined, 'bootstrap security process should finish without spawn errors');
    assert.equal(child.signal, null, 'bootstrap security process should not be terminated by a signal');
    assert.equal(child.status, 0, `bootstrap security process should pass; exit status=${child.status ?? 'unknown'}`);
    assert.match(child.stdout, /Production bootstrap seed security tests passed/);
    assert.equal(/[A-Za-z0-9_-]{43}/.test(`${child.stdout}\n${child.stderr}`), false, 'generated credentials never appear in child output');
  }),
  270_000,
);
