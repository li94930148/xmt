import type { DatabaseMigration } from './types';

/** Persist whether a replay must repeat auth and socket invalidation. */
export const userUpdateIdentityOutcomeMigration: DatabaseMigration = {
  version: '073',
  name: 'user_update_identity_outcome',
  checksum: '073-user-update-identity-outcome-v1',
  async up(executor) {
    const columns = await executor.execute('PRAGMA table_info(user_update_request_keys)');
    const columnNames = new Set(columns.rows.map((column) => String(column.name)));
    if (!columnNames.has('identity_changed')) {
      await executor.execute(`ALTER TABLE user_update_request_keys
        ADD COLUMN identity_changed INTEGER CHECK(identity_changed IS NULL OR identity_changed IN (0, 1))`);
    }

    const updatedColumns = await executor.execute('PRAGMA table_info(user_update_request_keys)');
    if (!updatedColumns.rows.some((column) => String(column.name) === 'identity_changed')) {
      throw new Error('USER_UPDATE_IDENTITY_OUTCOME_SCHEMA_INVALID');
    }
  },
};
