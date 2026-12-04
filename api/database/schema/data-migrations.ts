import { db } from '../connection.js';
import { apiLogger } from '../../observability/logger.js';

export async function migrateAnonymousFeedback() {
  const table = await db.execute(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'anonymous_feedback'`);
  const tableSql = String(table.rows[0]?.sql || '');
  const columns = await db.execute(`PRAGMA table_info(anonymous_feedback)`);
  const hasPublicColumn = columns.rows.some((column) => String(column.name) === 'is_public');
  const hasLegacyStatuses = tableSql.includes("'read'") || tableSql.includes("'done'");

  if (!hasLegacyStatuses) {
    if (!hasPublicColumn) {
      await db.execute(`ALTER TABLE anonymous_feedback ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT 1`);
    }
    return;
  }

  const transaction = await db.transaction('write');
  try {
    await transaction.execute(`ALTER TABLE anonymous_feedback RENAME TO anonymous_feedback_legacy`);
    await transaction.execute(`
      CREATE TABLE anonymous_feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK(type IN ('feature', 'usage', 'process', 'team', 'other')),
        content TEXT NOT NULL,
        need_reply BOOLEAN NOT NULL DEFAULT 0,
        reply_content TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'processing', 'completed')),
        is_public BOOLEAN NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await transaction.execute(`
      INSERT INTO anonymous_feedback (
        id, type, content, need_reply, reply_content, status, is_public, created_at, updated_at
      )
      SELECT
        id,
        type,
        content,
        need_reply,
        reply_content,
        CASE status WHEN 'read' THEN 'processing' WHEN 'done' THEN 'completed' ELSE 'pending' END,
        1,
        created_at,
        updated_at
      FROM anonymous_feedback_legacy
    `);
    await transaction.execute(`DROP TABLE anonymous_feedback_legacy`);
    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  } finally {
    transaction.close();
  }
}

export async function migrateHtmlToMarkdown() {
  try {
    // 检查是否需要迁移（content_markdown 为空但 content 不为空的记录）
    const needMigrate = await db.execute(`SELECT COUNT(*) as cnt FROM production WHERE content IS NOT NULL AND content != '' AND (content_markdown IS NULL OR content_markdown = '')`);
    const count = Number(needMigrate.rows[0]?.cnt || 0);
    if (count === 0) return;
    apiLogger.info({ module: 'database', operation: 'legacy_markdown_backfill.started', recordCount: count }, 'api.database.markdown_backfill_started');

    // 简单 HTML 转 Markdown（服务端用正则，不依赖 DOMParser）
    const htmlToMd = (html: string): string => {
      if (!html) return '';
      let md = html;
      md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, '# $1\n\n');
      md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, '## $1\n\n');
      md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, '### $1\n\n');
      md = md.replace(/<h4[^>]*>(.*?)<\/h4>/gi, '#### $1\n\n');
      md = md.replace(/<h5[^>]*>(.*?)<\/h5>/gi, '##### $1\n\n');
      md = md.replace(/<h6[^>]*>(.*?)<\/h6>/gi, '###### $1\n\n');
      md = md.replace(/<strong[^>]*>(.*?)<\/strong>/gi, '**$1**');
      md = md.replace(/<b[^>]*>(.*?)<\/b>/gi, '**$1**');
      md = md.replace(/<em[^>]*>(.*?)<\/em>/gi, '*$1*');
      md = md.replace(/<i[^>]*>(.*?)<\/i>/gi, '*$1*');
      md = md.replace(/<u[^>]*>(.*?)<\/u>/gi, '<u>$1</u>');
      md = md.replace(/<s[^>]*>(.*?)<\/s>/gi, '~~$1~~');
      md = md.replace(/<strike[^>]*>(.*?)<\/strike>/gi, '~~$1~~');
      md = md.replace(/<del[^>]*>(.*?)<\/del>/gi, '~~$1~~');
      md = md.replace(/<blockquote[^>]*>(.*?)<\/blockquote>/gi, '> $1\n');
      md = md.replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`');
      md = md.replace(/<pre[^>]*>(.*?)<\/pre>/gis, '```\n$1\n```\n');
      md = md.replace(/<br\s*\/?>/gi, '\n');
      md = md.replace(/<hr\s*\/?>/gi, '\n---\n');
      md = md.replace(/<a[^>]*href=["']([^"']*)["'][^>]*>(.*?)<\/a>/gi, '[$2]($1)');
      md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, '- $1\n');
      md = md.replace(/<ul[^>]*>/gi, '\n');
      md = md.replace(/<\/ul>/gi, '\n');
      md = md.replace(/<ol[^>]*>/gi, '\n');
      md = md.replace(/<\/ol>/gi, '\n');
      md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, '$1\n\n');
      md = md.replace(/<div[^>]*>(.*?)<\/div>/gi, '$1\n');
      md = md.replace(/<[^>]+>/g, '');
      md = md.replace(/&amp;/g, '&');
      md = md.replace(/&lt;/g, '<');
      md = md.replace(/&gt;/g, '>');
      md = md.replace(/&nbsp;/g, ' ');
      md = md.replace(/\n{3,}/g, '\n\n');
      return md.trim();
    };

    // 回填 production
    const rows = await db.execute(`SELECT id, content FROM production WHERE content IS NOT NULL AND content != '' AND (content_markdown IS NULL OR content_markdown = '')`);
    for (const row of rows.rows) {
      const md = htmlToMd(String(row.content || ''));
      if (md) {
        await db.execute({ sql: `UPDATE production SET content_markdown = ? WHERE id = ?`, args: [md, row.id] });
      }
    }

    // 回填 production_history
    const histRows = await db.execute(`SELECT id, content FROM production_history WHERE content IS NOT NULL AND content != '' AND (content_markdown IS NULL OR content_markdown = '')`);
    for (const row of histRows.rows) {
      const md = htmlToMd(String(row.content || ''));
      if (md) {
        await db.execute({ sql: `UPDATE production_history SET content_markdown = ? WHERE id = ?`, args: [md, row.id] });
      }
    }

    // 回填 topics outline
    const topicRows = await db.execute(`SELECT id, outline FROM topics WHERE outline IS NOT NULL AND outline != '' AND (outline_markdown IS NULL OR outline_markdown = '')`);
    for (const row of topicRows.rows) {
      const md = htmlToMd(String(row.outline || ''));
      if (md) {
        await db.execute({ sql: `UPDATE topics SET outline_markdown = ? WHERE id = ?`, args: [md, row.id] });
      }
    }

    apiLogger.info({ module: 'database', operation: 'legacy_markdown_backfill.completed' }, 'api.database.markdown_backfill_completed');
  } catch (e) {
    apiLogger.error({
      module: 'database',
      operation: 'legacy_markdown_backfill.failed',
      error: { code: 'BACKFILL_FAILED', name: e instanceof Error ? e.name : 'UnknownError' },
    }, 'api.database.markdown_backfill_failed');
  }
}
