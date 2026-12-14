import type { DatabaseMigration } from './types';
import { BJT_SQLITE_OFFSET_MODIFIER } from '../../../shared/time/index.js';

/** Add an isolated drama project/episode model and immutable approved-script snapshots. */
export const dramaProjectFoundationMigration: DatabaseMigration = {
  version: '071',
  name: 'drama_project_foundation',
  checksum: '071-drama-project-foundation-v1',
  async up(executor) {
    await executor.execute(`CREATE TABLE IF NOT EXISTS drama_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 2000),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      updated_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}'))
    )`);
    await executor.execute(`CREATE TABLE IF NOT EXISTS drama_project_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES drama_projects(id) ON DELETE RESTRICT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      project_role TEXT NOT NULL CHECK(project_role IN ('producer','writer','director','art','post')),
      added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      updated_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      UNIQUE(project_id,user_id,project_role)
    )`);
    await executor.execute(`CREATE TABLE IF NOT EXISTS drama_episodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES drama_projects(id) ON DELETE RESTRICT,
      episode_no INTEGER NOT NULL CHECK(episode_no BETWEEN 1 AND 999),
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE RESTRICT,
      owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      updated_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      UNIQUE(project_id,episode_no),
      UNIQUE(project_id,topic_id)
    )`);
    await executor.execute(`CREATE TABLE IF NOT EXISTS drama_script_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      episode_id INTEGER NOT NULL REFERENCES drama_episodes(id) ON DELETE RESTRICT,
      source_production_id INTEGER NOT NULL,
      source_topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE RESTRICT,
      source_topic_title TEXT NOT NULL,
      source_version TEXT NOT NULL,
      content TEXT NOT NULL,
      content_markdown TEXT,
      content_json TEXT,
      content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
      captured_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      captured_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      UNIQUE(episode_id,source_production_id,source_version,content_sha256)
    )`);
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_members_actor ON drama_project_members(user_id,project_id)');
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_episodes_project_order ON drama_episodes(project_id,episode_no,id)');
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_episodes_owner ON drama_episodes(owner_user_id,project_id)');
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_snapshots_episode ON drama_script_snapshots(episode_id,captured_at DESC,id DESC)');

    // Project assignment is explicit and scoped. A person assigned as an episode owner must be a member.
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_episode_owner_member_insert
      BEFORE INSERT ON drama_episodes
      WHEN NEW.owner_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM drama_project_members m WHERE m.project_id=NEW.project_id AND m.user_id=NEW.owner_user_id
      )
      BEGIN SELECT RAISE(ABORT,'DRAMA_EPISODE_OWNER_NOT_PROJECT_MEMBER'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_episode_owner_member_update
      BEFORE UPDATE OF project_id,owner_user_id ON drama_episodes
      WHEN NEW.owner_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM drama_project_members m WHERE m.project_id=NEW.project_id AND m.user_id=NEW.owner_user_id
      )
      BEGIN SELECT RAISE(ABORT,'DRAMA_EPISODE_OWNER_NOT_PROJECT_MEMBER'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_member_assigned_episode_guard
      BEFORE DELETE ON drama_project_members
      WHEN OLD.user_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM drama_project_members m
          WHERE m.project_id=OLD.project_id AND m.user_id=OLD.user_id AND m.id<>OLD.id
        )
        AND EXISTS (
          SELECT 1 FROM drama_episodes e
          WHERE e.project_id=OLD.project_id AND e.owner_user_id=OLD.user_id
        )
      BEGIN SELECT RAISE(ABORT,'DRAMA_MEMBER_HAS_ASSIGNED_EPISODES'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_member_assignment_update_guard
      BEFORE UPDATE OF project_id,user_id ON drama_project_members
      WHEN OLD.user_id IS NOT NULL
        AND (NEW.project_id<>OLD.project_id OR NEW.user_id IS NOT OLD.user_id)
        AND NOT EXISTS (
          SELECT 1 FROM drama_project_members m
          WHERE m.project_id=OLD.project_id AND m.user_id=OLD.user_id AND m.id<>OLD.id
        )
        AND EXISTS (
          SELECT 1 FROM drama_episodes e
          WHERE e.project_id=OLD.project_id AND e.owner_user_id=OLD.user_id
        )
      BEGIN SELECT RAISE(ABORT,'DRAMA_MEMBER_HAS_ASSIGNED_EPISODES'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_episode_topic_snapshot_guard
      BEFORE UPDATE OF project_id,topic_id ON drama_episodes
      WHEN EXISTS (SELECT 1 FROM drama_script_snapshots s WHERE s.episode_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'DRAMA_EPISODE_HAS_FINAL_SCRIPT_SNAPSHOT'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_snapshot_source_guard
      BEFORE INSERT ON drama_script_snapshots
      WHEN NOT EXISTS (
        SELECT 1 FROM drama_episodes e
        JOIN production p ON p.id=NEW.source_production_id
        JOIN topics t ON t.id=e.topic_id
        WHERE e.id=NEW.episode_id
          AND e.topic_id=NEW.source_topic_id
          AND p.topic_id=e.topic_id
          AND p.status='approved'
          AND COALESCE(p.version,'v1.0')=NEW.source_version
          AND t.title=NEW.source_topic_title
          AND COALESCE(p.content,'')=NEW.content
          AND p.content_markdown IS NEW.content_markdown
          AND p.content_json IS NEW.content_json
      )
      BEGIN SELECT RAISE(ABORT,'DRAMA_FINAL_SCRIPT_SOURCE_NOT_APPROVED'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_snapshot_immutable_update
      BEFORE UPDATE ON drama_script_snapshots
      BEGIN SELECT RAISE(ABORT,'DRAMA_SCRIPT_SNAPSHOT_IMMUTABLE'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_snapshot_immutable_delete
      BEFORE DELETE ON drama_script_snapshots
      BEGIN SELECT RAISE(ABORT,'DRAMA_SCRIPT_SNAPSHOT_IMMUTABLE'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_topic_referenced_delete_guard
      BEFORE DELETE ON topics
      WHEN EXISTS (SELECT 1 FROM drama_episodes e WHERE e.topic_id=OLD.id)
        OR EXISTS (SELECT 1 FROM drama_script_snapshots s WHERE s.source_topic_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'DRAMA_TOPIC_IS_REFERENCED'); END`);

    const expectedColumns: Record<string, string[]> = {
      drama_projects: ['id','title','description','status','created_by','created_at','updated_at'],
      drama_project_members: ['id','project_id','user_id','project_role','added_by','created_at','updated_at'],
      drama_episodes: ['id','project_id','episode_no','title','topic_id','owner_user_id','status','created_by','created_at','updated_at'],
      drama_script_snapshots: ['id','episode_id','source_production_id','source_topic_id','source_topic_title','source_version','content','content_markdown','content_json','content_sha256','captured_by','captured_at'],
    };
    for (const [table, expected] of Object.entries(expectedColumns)) {
      const columns = await executor.execute(`PRAGMA table_info(${table})`);
      const actual = new Set(columns.rows.map((row) => String(row.name)));
      if (!expected.every((column) => actual.has(column))) throw new Error(`DRAMA_SCHEMA_INVALID:${table}`);
    }
    const triggerRows = await executor.execute({
      sql: "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'drama_%'",
      args: [],
    });
    const triggerNames = new Set(triggerRows.rows.map((row) => String(row.name)));
    for (const trigger of [
      'drama_episode_owner_member_insert', 'drama_episode_owner_member_update', 'drama_member_assigned_episode_guard',
      'drama_member_assignment_update_guard',
      'drama_episode_topic_snapshot_guard', 'drama_snapshot_source_guard', 'drama_snapshot_immutable_update',
      'drama_snapshot_immutable_delete', 'drama_topic_referenced_delete_guard',
    ]) {
      if (!triggerNames.has(trigger)) throw new Error(`DRAMA_TRIGGER_MISSING:${trigger}`);
    }
  },
};
