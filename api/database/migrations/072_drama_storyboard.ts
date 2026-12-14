import type { DatabaseMigration } from './types';
import { BJT_SQLITE_OFFSET_MODIFIER } from '../../../shared/time/index.js';

/** Add stable scene, shot, and comment identities for episode storyboards. */
export const dramaStoryboardMigration: DatabaseMigration = {
  version: '072',
  name: 'drama_storyboard',
  checksum: '072-drama-storyboard-v1',
  async up(executor) {
    await executor.execute(`CREATE TABLE IF NOT EXISTS drama_scenes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      episode_id INTEGER NOT NULL REFERENCES drama_episodes(id) ON DELETE RESTRICT,
      scene_no INTEGER NOT NULL CHECK(scene_no BETWEEN 1 AND 999),
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 160),
      location TEXT NOT NULL DEFAULT '' CHECK(length(location) <= 240),
      time_of_day TEXT NOT NULL DEFAULT 'unspecified' CHECK(time_of_day IN ('day','night','dawn','dusk','unspecified')),
      notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 4000),
      layout_revision INTEGER NOT NULL DEFAULT 1 CHECK(layout_revision > 0),
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      updated_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      UNIQUE(episode_id,scene_no)
    )`);
    await executor.execute(`CREATE TABLE IF NOT EXISTS drama_shots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scene_id INTEGER NOT NULL REFERENCES drama_scenes(id) ON DELETE RESTRICT,
      sort_order INTEGER NOT NULL,
      action TEXT NOT NULL DEFAULT '' CHECK(length(action) <= 6000),
      shot_size TEXT NOT NULL DEFAULT '' CHECK(length(shot_size) <= 80),
      camera_move TEXT NOT NULL DEFAULT '' CHECK(length(camera_move) <= 240),
      dialogue_sound TEXT NOT NULL DEFAULT '' CHECK(length(dialogue_sound) <= 4000),
      target_seconds REAL CHECK(target_seconds IS NULL OR target_seconds BETWEEN 0 AND 3600),
      owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','blocked','completed')),
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      updated_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}')),
      UNIQUE(scene_id,sort_order)
    )`);
    await executor.execute(`CREATE TABLE IF NOT EXISTS drama_shot_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shot_id INTEGER NOT NULL REFERENCES drama_shots(id) ON DELETE RESTRICT,
      body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 4000),
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT (datetime('now', '${BJT_SQLITE_OFFSET_MODIFIER}'))
    )`);
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_scenes_episode_order ON drama_scenes(episode_id,scene_no,id)');
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_shots_scene_order ON drama_shots(scene_id,sort_order,id)');
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_shots_owner_status ON drama_shots(owner_user_id,status,scene_id)');
    await executor.execute('CREATE INDEX IF NOT EXISTS idx_drama_shot_comments_shot ON drama_shot_comments(shot_id,created_at,id)');
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_shot_owner_member_insert
      BEFORE INSERT ON drama_shots
      WHEN NEW.owner_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM drama_scenes s
        JOIN drama_episodes e ON e.id=s.episode_id
        JOIN drama_project_members m ON m.project_id=e.project_id AND m.user_id=NEW.owner_user_id
        WHERE s.id=NEW.scene_id
      )
      BEGIN SELECT RAISE(ABORT,'DRAMA_SHOT_OWNER_NOT_PROJECT_MEMBER'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_shot_owner_member_update
      BEFORE UPDATE OF scene_id,owner_user_id ON drama_shots
      WHEN NEW.owner_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM drama_scenes s
        JOIN drama_episodes e ON e.id=s.episode_id
        JOIN drama_project_members m ON m.project_id=e.project_id AND m.user_id=NEW.owner_user_id
        WHERE s.id=NEW.scene_id
      )
      BEGIN SELECT RAISE(ABORT,'DRAMA_SHOT_OWNER_NOT_PROJECT_MEMBER'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_shot_assignee_remove_guard
      BEFORE DELETE ON drama_project_members
      WHEN OLD.user_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM drama_project_members m WHERE m.project_id=OLD.project_id AND m.user_id=OLD.user_id AND m.id<>OLD.id
        )
        AND EXISTS (
          SELECT 1 FROM drama_shots sh
          JOIN drama_scenes s ON s.id=sh.scene_id
          JOIN drama_episodes e ON e.id=s.episode_id
          WHERE e.project_id=OLD.project_id AND sh.owner_user_id=OLD.user_id
        )
      BEGIN SELECT RAISE(ABORT,'DRAMA_MEMBER_HAS_ASSIGNED_SHOTS'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_shot_comment_immutable_update
      BEFORE UPDATE ON drama_shot_comments
      BEGIN SELECT RAISE(ABORT,'DRAMA_SHOT_COMMENT_APPEND_ONLY'); END`);
    await executor.execute(`CREATE TRIGGER IF NOT EXISTS drama_shot_comment_immutable_delete
      BEFORE DELETE ON drama_shot_comments
      BEGIN SELECT RAISE(ABORT,'DRAMA_SHOT_COMMENT_APPEND_ONLY'); END`);

    const expectedColumns: Record<string, string[]> = {
      drama_scenes: ['id','episode_id','scene_no','title','location','time_of_day','notes','layout_revision','created_by','created_at','updated_at'],
      drama_shots: ['id','scene_id','sort_order','action','shot_size','camera_move','dialogue_sound','target_seconds','owner_user_id','status','revision','created_by','created_at','updated_at'],
      drama_shot_comments: ['id','shot_id','body','created_by','created_at'],
    };
    for (const [table, expected] of Object.entries(expectedColumns)) {
      const columns = await executor.execute(`PRAGMA table_info(${table})`);
      const actual = new Set(columns.rows.map((row) => String(row.name)));
      if (!expected.every((column) => actual.has(column))) throw new Error(`DRAMA_SCHEMA_INVALID:${table}`);
    }
  },
};
