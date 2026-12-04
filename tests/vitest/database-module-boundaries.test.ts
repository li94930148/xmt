import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const modules = [
  'api/database/db.ts',
  'api/database/connection.ts',
  'api/database/schema.ts',
  'api/database/seed.ts',
  'api/database/schema/core.ts',
  'api/database/schema/content.ts',
  'api/database/schema/social.ts',
  'api/database/schema/reports.ts',
  'api/database/schema/access-workflow.ts',
  'api/database/schema/data-migrations.ts',
  'api/database/schema/time-migrations.ts',
  'api/database/schema/indexes.ts',
];

describe('database module boundaries', () => {
  it('keeps the public db entrypoint small and compatible', () => {
    const entrypoint = fs.readFileSync(path.join(projectRoot, 'api/database/db.ts'), 'utf8');
    expect(entrypoint.split('\n').length).toBeLessThanOrEqual(100);
    expect(entrypoint).toContain("export { dbPath, db, SQLITE_BUSY_TIMEOUT_MS, configureDatabaseConnection } from './connection.js'");
    for (const exportedName of ['initDatabase', 'saveDatabase', 'closeDatabase']) {
      expect(entrypoint).toMatch(new RegExp(`export (?:async )?function ${exportedName}\\(`));
    }
  });

  it('keeps each database responsibility module below 800 lines', () => {
    for (const relativePath of modules) {
      const source = fs.readFileSync(path.join(projectRoot, relativePath), 'utf8');
      expect(source.split('\n').length, relativePath).toBeLessThanOrEqual(800);
    }
  });
});
