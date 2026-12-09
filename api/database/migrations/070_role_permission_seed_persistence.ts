import type { DatabaseMigration } from './types';

/** Record the switch to creation-only role defaults without rewriting existing grants. */
export const rolePermissionSeedPersistenceMigration: DatabaseMigration = {
  version: '070',
  name: 'role_permission_seed_persistence',
  checksum: '070-role-permission-seed-persistence-v1',
  async up(executor) {
    await executor.execute({
      sql: `INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, ?)`,
      args: ['role_permission_seed_policy_20261209', 'existing_role_bindings_preserved'],
    });
  },
};
