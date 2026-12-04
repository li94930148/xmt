import { db } from '../connection.js';
import { apiLogger } from '../../observability/logger.js';
import { BJT_SQLITE_OFFSET_MODIFIER, formatBjtDatabase } from '../../../shared/time/index.js';

async function insertAppMeta(key: string, value: string) {
  await db.execute({
    sql: 'INSERT INTO app_meta (key, value, created_at) VALUES (?, ?, ?)',
    args: [key, value, formatBjtDatabase()],
  });
}

export async function runTimeMigrations() {
  // Compatibility guard for installations created before the OpenAPI account
  // model. Keep legacy NOT NULL fields available to protect OAuth inserts.
  const douyinAccountColumns = await db.execute(`PRAGMA table_info(douyin_accounts)`);
  const douyinAccountColumnNames = new Set(douyinAccountColumns.rows.map((row) => String(row.name)));
  if (!douyinAccountColumnNames.has('name')) {
    await db.execute(`ALTER TABLE douyin_accounts ADD COLUMN name TEXT NOT NULL DEFAULT '抖音账号'`);
  }
  if (!douyinAccountColumnNames.has('profile_url')) {
    await db.execute(`ALTER TABLE douyin_accounts ADD COLUMN profile_url TEXT NOT NULL DEFAULT ''`);
  }
  await db.execute(`UPDATE douyin_accounts SET name = '抖音账号' WHERE name IS NULL OR TRIM(name) = ''`);
  await db.execute(`UPDATE douyin_accounts SET profile_url = '' WHERE profile_url IS NULL`);

  // Report permission aliases used by the restored /api/reports compatibility API.
  const reportPermissions: Array<[string, string]> = [
    ['report:view', '查看日报'], ['report:create', '提交日报'], ['report:manage', '管理日报'],
  ];
  for (const [code, name] of reportPermissions) {
    await db.execute({ sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, 'report')`, args: [code, name] });
  }
  const reportRoleRules: Record<string, string[]> = {
    admin: reportPermissions.map(([code]) => code), director: ['report:view', 'report:manage'],
    member: ['report:view', 'report:create'], editor: ['report:view', 'report:create'], copywriter: ['report:view', 'report:create'], post_production: ['report:view', 'report:create'], camera: ['report:view', 'report:create'],
  };
  for (const [roleCode, codes] of Object.entries(reportRoleRules)) {
    const role = await db.execute({ sql: `SELECT id FROM roles WHERE code=?`, args: [roleCode] });
    if (!role.rows[0]) continue;
    for (const code of codes) await db.execute({ sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code=?`, args: [role.rows[0].id, code] });
  }

  const metricAvailabilityMigration = await db.execute({ sql: `SELECT value FROM app_meta WHERE key = ?`, args: ['social_review_unknown_interaction_20260714'] });
  if (metricAvailabilityMigration.rows.length === 0) {
    await db.execute(`UPDATE social_videos SET likes = NULL, comments = NULL, shares = NULL, collects = NULL WHERE source_type = 'creator_item_api' AND likes = 0 AND comments = 0 AND shares = 0 AND collects = 0`);
    await insertAppMeta('social_review_unknown_interaction_20260714', 'done');
  }

  // Idempotent permission migration for databases that already have roles.
  const douyinPermissions = [
    ['douyin:view', '查看抖音运营数据', 'douyin'], ['douyin:account', '管理抖音授权账号', 'douyin'],
    ['douyin:sync', '同步抖音开放平台数据', 'douyin'], ['douyin:report', '生成抖音运营报告', 'douyin'],
  ];
  const creatorPermissions = [
    ['creator:data:view', '查看授权创作者数据', 'creator'],
    ['creator:data:manage', '管理创作者数据与授权范围', 'creator'],
    ['creator:report:view', '查看创作者分析报告', 'creator'],
    ['creator:report:manage', '生成创作者分析报告', 'creator'],
  ];
  for (const [code, name, module] of creatorPermissions) {
    await db.execute({ sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, ?)`, args: [code, name, module] });
  }
  for (const roleCode of ['admin', 'director']) {
    await db.execute({ sql: `INSERT OR IGNORE INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r,permissions p WHERE r.code=? AND p.code IN ('creator:data:view','creator:data:manage','creator:report:view','creator:report:manage')`, args: [roleCode] });
  }
  for (const roleCode of ['member', 'editor', 'copywriter', 'post_production', 'camera']) {
    await db.execute({ sql: `INSERT OR IGNORE INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r,permissions p WHERE r.code=? AND p.code IN ('creator:data:view','creator:report:view')`, args: [roleCode] });
  }
  for (const [code, name, module] of douyinPermissions) {
    await db.execute({ sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, ?)`, args: [code, name, module] });
  }
  const operatorRoles = await db.execute(`SELECT id FROM roles WHERE code IN ('admin', 'director')`);
  const operatorPerms = await db.execute(`SELECT id FROM permissions WHERE code IN ('douyin:view', 'douyin:account', 'douyin:sync', 'douyin:report')`);
  for (const role of operatorRoles.rows) for (const permission of operatorPerms.rows) {
    await db.execute({ sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`, args: [role.id, permission.id] });
  }
  try {
    await db.execute(`DROP INDEX IF EXISTS idx_calendar_events_user`);
    await db.execute(`DROP INDEX IF EXISTS idx_calendar_events_date`);
  } catch (error) {
    apiLogger.warn({
      module: 'database',
      operation: 'legacy_calendar_indexes.cleanup_failed',
      error: { code: 'INDEX_CLEANUP_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
    }, 'api.database.legacy_index_cleanup_failed');
  }

  const tzMigrated = await db.execute({
    sql: `SELECT value FROM app_meta WHERE key = ?`,
    args: ['tz_migration_20260611'],
  });

  if (tzMigrated.rows.length === 0) {
    // 历史上部分表依赖 CURRENT_TIMESTAMP，SQLite 默认会写入 UTC。
    // 这里把用户最敏感的几类数据统一平移到北京时间，避免前后显示规则混杂。
    const migrationStatements = [
      `UPDATE messages SET created_at = datetime(created_at, '${BJT_SQLITE_OFFSET_MODIFIER}') WHERE created_at IS NOT NULL`,
      `UPDATE inspirations SET created_at = datetime(created_at, '${BJT_SQLITE_OFFSET_MODIFIER}'), updated_at = datetime(updated_at, '${BJT_SQLITE_OFFSET_MODIFIER}') WHERE created_at IS NOT NULL`,
      `UPDATE inspiration_comments SET created_at = datetime(created_at, '${BJT_SQLITE_OFFSET_MODIFIER}') WHERE created_at IS NOT NULL`,
      `UPDATE announcements SET created_at = datetime(created_at, '${BJT_SQLITE_OFFSET_MODIFIER}'), updated_at = datetime(updated_at, '${BJT_SQLITE_OFFSET_MODIFIER}') WHERE created_at IS NOT NULL`,
    ];

    for (const sql of migrationStatements) {
      await db.execute(sql);
    }

    await insertAppMeta('tz_migration_20260611', 'done');
  }

  const rolePermissionSyncKey = 'role_perm_sync_20260616_member_editor_scope';
  const rolePermissionSync = await db.execute({
    sql: `SELECT value FROM app_meta WHERE key = ?`,
    args: [rolePermissionSyncKey],
  });

  if (rolePermissionSync.rows.length === 0) {
    const roles = await db.execute(
      `SELECT id, code FROM roles WHERE code IN ('member', 'editor')`
    );
    const permissions = await db.execute(
      `SELECT id, code FROM permissions WHERE code IN ('analytics:view', 'export:data')`
    );

    const roleIdByCode = new Map<string, number>();
    for (const row of roles.rows) {
      const roleId = Number((row as Record<string, unknown>).id);
      const roleCode = String((row as Record<string, unknown>).code ?? '');
      if (!roleId || !roleCode) {
        continue;
      }
      roleIdByCode.set(roleCode, roleId);
    }

    const permissionIdByCode = new Map<string, number>();
    for (const row of permissions.rows) {
      const permissionId = Number((row as Record<string, unknown>).id);
      const permissionCode = String((row as Record<string, unknown>).code ?? '');
      if (!permissionId || !permissionCode) {
        continue;
      }
      permissionIdByCode.set(permissionCode, permissionId);
    }

    const staleBindings: Array<[string, string]> = [
      ['member', 'analytics:view'],
      ['member', 'export:data'],
      ['editor', 'analytics:view'],
    ];

    for (const [roleCode, permissionCode] of staleBindings) {
      const roleId = roleIdByCode.get(roleCode);
      const permissionId = permissionIdByCode.get(permissionCode);
      if (!roleId || !permissionId) {
        continue;
      }

      await db.execute({
        sql: `DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?`,
        args: [roleId, permissionId],
      });
    }

    await insertAppMeta(rolePermissionSyncKey, 'done');
  }

  const permissionSeedSyncKey = 'permission_seed_sync_20260616_followup';
  const permissionSeedSync = await db.execute({
    sql: `SELECT value FROM app_meta WHERE key = ?`,
    args: [permissionSeedSyncKey],
  });

  if (permissionSeedSync.rows.length === 0) {
    const supplementalPermissions: Array<[string, string, string]> = [
      ['production:delete', '删除创作记录', 'production'],
      ['comment:delete', '删除流程评论', 'workflow'],
      ['inspiration:delete', '删除灵感', 'inspiration'],
      ['inspiration:promote', '灵感转选题', 'inspiration'],
    ];

    for (const [code, name, module] of supplementalPermissions) {
      await db.execute({
        sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, ?)`,
        args: [code, name, module],
      });
    }

    const roles = await db.execute(
      `SELECT id, code FROM roles WHERE code IN ('admin', 'director')`
    );
    const permissions = await db.execute(
      `SELECT id, code FROM permissions WHERE code IN ('production:delete', 'comment:delete', 'inspiration:delete', 'inspiration:promote')`
    );

    const roleIdByCode = new Map<string, number>();
    for (const row of roles.rows) {
      const roleId = Number((row as Record<string, unknown>).id);
      const roleCode = String((row as Record<string, unknown>).code ?? '');
      if (!roleId || !roleCode) {
        continue;
      }
      roleIdByCode.set(roleCode, roleId);
    }

    const permissionIdByCode = new Map<string, number>();
    for (const row of permissions.rows) {
      const permissionId = Number((row as Record<string, unknown>).id);
      const permissionCode = String((row as Record<string, unknown>).code ?? '');
      if (!permissionId || !permissionCode) {
        continue;
      }
      permissionIdByCode.set(permissionCode, permissionId);
    }

    for (const roleCode of ['admin', 'director']) {
      const roleId = roleIdByCode.get(roleCode);
      if (!roleId) {
        continue;
      }

      for (const permissionCode of ['production:delete', 'comment:delete', 'inspiration:delete', 'inspiration:promote']) {
        const permissionId = permissionIdByCode.get(permissionCode);
        if (!permissionId) {
          continue;
        }

        await db.execute({
          sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
          args: [roleId, permissionId],
        });
      }
    }

    await insertAppMeta(permissionSeedSyncKey, 'done');
  }

  const systemSettingsSeedSyncKey = 'permission_seed_sync_20260616_system_settings';
  const systemSettingsSeedSync = await db.execute({
    sql: `SELECT value FROM app_meta WHERE key = ?`,
    args: [systemSettingsSeedSyncKey],
  });

  if (systemSettingsSeedSync.rows.length === 0) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, ?)`,
      args: ['system:settings', '管理系统设置', 'system'],
    });

    const adminRole = await db.execute(`SELECT id FROM roles WHERE code = 'admin'`);
    const systemSettingsPermission = await db.execute(
      `SELECT id FROM permissions WHERE code = 'system:settings'`,
    );

    const adminRoleId = Number(adminRole.rows[0]?.id || 0);
    const permissionId = Number(systemSettingsPermission.rows[0]?.id || 0);

    if (adminRoleId && permissionId) {
      await db.execute({
        sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
        args: [adminRoleId, permissionId],
      });
    }

    await insertAppMeta(systemSettingsSeedSyncKey, 'done');
  }

  const dailyReportSeedSyncKey = 'daily_report_seed_sync_20260701';
  const dailyReportSeedSync = await db.execute({
    sql: `SELECT value FROM app_meta WHERE key = ?`,
    args: [dailyReportSeedSyncKey],
  });

  if (dailyReportSeedSync.rows.length === 0) {
    const dailyReportPermissions: Array<[string, string, string]> = [
      ['report:daily:submit', '提交日报', 'report'],
      ['report:daily:view_team', '查看团队日报', 'report'],
      ['report:daily:review', '审核日报', 'report'],
      ['report:daily:subscribe', '订阅日报', 'report'],
      ['report:daily:archive', '查看日报归档', 'report'],
    ];

    for (const [code, name, module] of dailyReportPermissions) {
      await db.execute({
        sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, ?)`,
        args: [code, name, module],
      });
    }

    const roles = await db.execute(
      `SELECT id, code FROM roles WHERE code IN ('admin', 'director', 'member', 'editor')`
    );
    const permissions = await db.execute(
      `SELECT id, code FROM permissions WHERE module = 'report'`
    );

    const roleIdByCode = new Map<string, number>();
    for (const row of roles.rows) {
      const roleId = Number((row as Record<string, unknown>).id);
      const roleCode = String((row as Record<string, unknown>).code ?? '');
      if (roleId && roleCode) {
        roleIdByCode.set(roleCode, roleId);
      }
    }

    const permissionIdByCode = new Map<string, number>();
    for (const row of permissions.rows) {
      const permissionId = Number((row as Record<string, unknown>).id);
      const permissionCode = String((row as Record<string, unknown>).code ?? '');
      if (permissionId && permissionCode) {
        permissionIdByCode.set(permissionCode, permissionId);
      }
    }

    const rolePermissions: Record<string, string[]> = {
      admin: dailyReportPermissions.map(([code]) => code),
      director: ['report:daily:view_team', 'report:daily:review', 'report:daily:subscribe', 'report:daily:archive'],
      member: ['report:daily:submit', 'report:daily:archive'],
      editor: ['report:daily:submit', 'report:daily:archive'],
    };

    for (const [roleCode, permissionCodes] of Object.entries(rolePermissions)) {
      const roleId = roleIdByCode.get(roleCode);
      if (!roleId) {
        continue;
      }

      for (const permissionCode of permissionCodes) {
        const permissionId = permissionIdByCode.get(permissionCode);
        if (!permissionId) {
          continue;
        }

        await db.execute({
          sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
          args: [roleId, permissionId],
        });
      }
    }

    const defaultTemplate = await db.execute(
      `SELECT id FROM daily_report_templates WHERE is_default = 1 AND active = 1 LIMIT 1`
    );

    if (defaultTemplate.rows.length === 0) {
      const templateCreatedAt = formatBjtDatabase();
      await db.execute({
        sql: `INSERT INTO daily_report_templates (name, description, sections_json, is_default, active, created_at, updated_at)
              VALUES (?, ?, ?, 1, 1, ?, ?)`,
        args: [
          '默认日报模板',
          '日报 MVP 默认模板',
          JSON.stringify([
            { key: 'done', title: '今日完成' },
            { key: 'progress', title: '进行中' },
            { key: 'risk', title: '风险与阻塞' },
            { key: 'tomorrow', title: '明日计划' },
          ]),
          templateCreatedAt,
          templateCreatedAt,
        ],
      });
    }

    await insertAppMeta(dailyReportSeedSyncKey, 'done');
  }

  const dailyWorkspacePermissionSyncKey = 'daily_workspace_permission_sync_20260803';
  const dailyWorkspacePermissionSync = await db.execute({ sql: `SELECT value FROM app_meta WHERE key = ?`, args: [dailyWorkspacePermissionSyncKey] });
  if (dailyWorkspacePermissionSync.rows.length === 0) {
    const workspacePermissions: Array<[string, string]> = [
      ['report:daily:view_analysis', '查看日报数据分析'],
      ['report:template:create', '创建日报模板'],
      ['report:template:update', '编辑日报模板'],
      ['report:template:delete', '删除日报模板'],
    ];
    for (const [code, name] of workspacePermissions) {
      await db.execute({ sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, 'report')`, args: [code, name] });
    }
    const roles = await db.execute(`SELECT id, code FROM roles WHERE code IN ('admin', 'director', 'member', 'editor')`);
    const permissionRows = await db.execute({ sql: `SELECT id, code FROM permissions WHERE code IN (${workspacePermissions.map(() => '?').join(',')})`, args: workspacePermissions.map(([code]) => code) });
    const permissionIds = new Map(permissionRows.rows.map((row) => [String((row as any).code), Number((row as any).id)]));
    for (const role of roles.rows) {
      const roleCode = String((role as any).code);
      const roleId = Number((role as any).id);
      const codes = roleCode === 'admin' || roleCode === 'director' ? workspacePermissions.map(([code]) => code) : [];
      for (const code of codes) {
        const permissionId = permissionIds.get(code);
        if (permissionId) await db.execute({ sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`, args: [roleId, permissionId] });
      }
    }
    await insertAppMeta(dailyWorkspacePermissionSyncKey, 'done');
  }

  const retroSeedSyncKey = 'retro_seed_sync_20260702';
  const retroSeedSync = await db.execute({
    sql: `SELECT value FROM app_meta WHERE key = ?`,
    args: [retroSeedSyncKey],
  });

  if (retroSeedSync.rows.length === 0) {
    const retroPermissions: Array<[string, string, string]> = [
      ['analytics:retro:view', '查看数据复盘', 'analytics'],
      ['analytics:retro:create', '创建数据复盘', 'analytics'],
      ['analytics:retro:publish', '发布数据复盘', 'analytics'],
      ['analytics:retro:archive', '归档数据复盘', 'analytics'],
      ['analytics:retro:action_manage', '管理复盘行动项', 'analytics'],
      ['analytics:retro:template_manage', '管理复盘模板', 'analytics'],
    ];

    for (const [code, name, module] of retroPermissions) {
      await db.execute({
        sql: `INSERT OR IGNORE INTO permissions (code, name, module) VALUES (?, ?, ?)`,
        args: [code, name, module],
      });
    }

    const roles = await db.execute(
      `SELECT id, code FROM roles WHERE code IN ('admin', 'director', 'member', 'editor')`
    );
    const permissions = await db.execute({
      sql: `SELECT id, code FROM permissions WHERE code IN (${retroPermissions.map(() => '?').join(',')})`,
      args: retroPermissions.map(([code]) => code),
    });

    const roleIdByCode = new Map<string, number>();
    for (const row of roles.rows) {
      const roleId = Number((row as Record<string, unknown>).id);
      const roleCode = String((row as Record<string, unknown>).code ?? '');
      if (roleId && roleCode) {
        roleIdByCode.set(roleCode, roleId);
      }
    }

    const permissionIdByCode = new Map<string, number>();
    for (const row of permissions.rows) {
      const permissionId = Number((row as Record<string, unknown>).id);
      const permissionCode = String((row as Record<string, unknown>).code ?? '');
      if (permissionId && permissionCode) {
        permissionIdByCode.set(permissionCode, permissionId);
      }
    }

    const rolePermissions: Record<string, string[]> = {
      admin: retroPermissions.map(([code]) => code),
      director: ['analytics:retro:view', 'analytics:retro:create', 'analytics:retro:publish', 'analytics:retro:action_manage'],
      member: ['analytics:retro:view'],
      editor: ['analytics:retro:view'],
    };

    for (const [roleCode, permissionCodes] of Object.entries(rolePermissions)) {
      const roleId = roleIdByCode.get(roleCode);
      if (!roleId) {
        continue;
      }

      for (const permissionCode of permissionCodes) {
        const permissionId = permissionIdByCode.get(permissionCode);
        if (!permissionId) {
          continue;
        }

        await db.execute({
          sql: `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
          args: [roleId, permissionId],
        });
      }
    }

    const defaultRetroTemplate = await db.execute(
      `SELECT id FROM retro_templates WHERE category = 'weekly' AND status = 'active' LIMIT 1`
    );

    if (defaultRetroTemplate.rows.length === 0) {
      const templateCreatedAt = formatBjtDatabase();
      await db.execute({
        sql: `INSERT INTO retro_templates
          (name, category, description, schema_json, metric_bindings_json, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
        args: [
          'Weekly content retrospective',
          'weekly',
          'Default weekly retrospective template for content workflow and daily report signals.',
          JSON.stringify({
            sections: [
              { key: 'summary', title: 'Summary' },
              { key: 'wins', title: 'Wins' },
              { key: 'risks', title: 'Risks' },
              { key: 'actions', title: 'Actions' },
            ],
          }),
          JSON.stringify({
            metrics: [
              'topics_count',
              'production_count',
              'publishing_count',
              'daily_reports_submitted_count',
              'daily_reports_risk_count',
            ],
          }),
          templateCreatedAt,
          templateCreatedAt,
        ],
      });
    }

    await insertAppMeta(retroSeedSyncKey, 'done');
  }
}
