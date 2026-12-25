import type { DatabaseMigration } from './types';

/** Project-shared resource versions and immutable shot deliveries. */
export const dramaAssetDeliveriesMigration: DatabaseMigration = {
  version: '074',
  name: 'drama_asset_deliveries',
  checksum: '074-drama-asset-deliveries-v1',
  async up(db) {
    await db.execute(`CREATE TABLE IF NOT EXISTS drama_asset_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES drama_projects(id) ON DELETE RESTRICT,
      resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
      resource_title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('character','scene','prop')),
      version_label TEXT NOT NULL CHECK(length(trim(version_label)) BETWEEN 1 AND 80),
      references_json TEXT NOT NULL CHECK(json_valid(references_json)),
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      UNIQUE(project_id,resource_id,version_label)
    )`);
    await db.execute(`CREATE TABLE IF NOT EXISTS drama_shot_asset_versions (
      shot_id INTEGER NOT NULL REFERENCES drama_shots(id) ON DELETE RESTRICT,
      asset_version_id INTEGER NOT NULL REFERENCES drama_asset_versions(id) ON DELETE RESTRICT,
      PRIMARY KEY(shot_id,asset_version_id)
    )`);
    await db.execute(`CREATE TABLE IF NOT EXISTS drama_shot_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shot_id INTEGER NOT NULL REFERENCES drama_shots(id) ON DELETE RESTRICT,
      version_label TEXT NOT NULL CHECK(length(trim(version_label)) BETWEEN 1 AND 80),
      external_url TEXT NOT NULL,
      asset_snapshot_json TEXT NOT NULL CHECK(json_valid(asset_snapshot_json) AND json_type(asset_snapshot_json)='array'),
      notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 4000),
      submitted_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      submitted_at TEXT NOT NULL,
      UNIQUE(shot_id,version_label)
    )`);
    await db.execute(`CREATE TABLE IF NOT EXISTS drama_delivery_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      delivery_id INTEGER NOT NULL UNIQUE REFERENCES drama_shot_deliveries(id) ON DELETE RESTRICT,
      decision TEXT NOT NULL CHECK(decision IN ('accepted','rejected')),
      notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 4000),
      reviewed_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      reviewed_at TEXT NOT NULL
    )`);
    await db.execute('CREATE INDEX IF NOT EXISTS idx_drama_asset_project ON drama_asset_versions(project_id,resource_id,id)');
    await db.execute('CREATE INDEX IF NOT EXISTS idx_drama_delivery_shot ON drama_shot_deliveries(shot_id,id)');
    await db.execute(`CREATE TRIGGER IF NOT EXISTS drama_shot_asset_project_guard
      BEFORE INSERT ON drama_shot_asset_versions WHEN NOT EXISTS (
        SELECT 1 FROM drama_shots sh JOIN drama_scenes s ON s.id=sh.scene_id
        JOIN drama_episodes e ON e.id=s.episode_id JOIN drama_asset_versions a ON a.project_id=e.project_id
        WHERE sh.id=NEW.shot_id AND a.id=NEW.asset_version_id
      ) BEGIN SELECT RAISE(ABORT,'DRAMA_ASSET_PROJECT_MISMATCH'); END`);
    await db.execute(`CREATE TRIGGER IF NOT EXISTS drama_shot_asset_no_update
      BEFORE UPDATE ON drama_shot_asset_versions BEGIN SELECT RAISE(ABORT,'DRAMA_ASSET_LINK_REPLACE_REQUIRED'); END`);
    await db.execute(`CREATE TRIGGER IF NOT EXISTS drama_delivery_asset_snapshot_guard
      BEFORE INSERT ON drama_shot_deliveries WHEN EXISTS (
        SELECT 1 FROM json_each(NEW.asset_snapshot_json) j WHERE j.type <> 'integer' OR NOT EXISTS (
          SELECT 1 FROM drama_shot_asset_versions l WHERE l.shot_id=NEW.shot_id AND l.asset_version_id=j.value
        )
      ) BEGIN SELECT RAISE(ABORT,'DRAMA_DELIVERY_ASSET_MISMATCH'); END`);
    for (const table of ['drama_asset_versions','drama_shot_deliveries','drama_delivery_reviews']) {
      for (const operation of ['UPDATE','DELETE']) {
        await db.execute(`CREATE TRIGGER IF NOT EXISTS ${table}_immutable_${operation.toLowerCase()}
          BEFORE ${operation} ON ${table} BEGIN SELECT RAISE(ABORT,'DRAMA_HISTORY_IMMUTABLE'); END`);
      }
    }
    for (const table of ['drama_asset_versions','drama_shot_asset_versions','drama_shot_deliveries','drama_delivery_reviews']) {
      const columns = await db.execute(`PRAGMA table_info(${table})`);
      if (!columns.rows.length) throw new Error(`DRAMA_ASSET_SCHEMA_INVALID:${table}`);
    }
  },
};
