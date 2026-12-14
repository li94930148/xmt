export type WorkflowScriptBaselineSource = {
  productionId: number | null;
  version: string | null;
};

export type WorkflowScriptBaseline = {
  content: string;
  source: WorkflowScriptBaselineSource;
};

type ScriptBaselineTransaction = {
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
};

type ScriptBaselineRecord = {
  script_content?: string | null;
  script_source_production_id?: number | null;
  script_source_version?: string | null;
};

function sourceReference(productionId: unknown, version: unknown): WorkflowScriptBaselineSource | null {
  const hasProductionId = productionId !== null && productionId !== undefined;
  const hasVersion = version !== null && version !== undefined;
  if (!hasProductionId && !hasVersion) return { productionId: null, version: null };
  const parsedId = Number(productionId);
  if (!Number.isSafeInteger(parsedId) || parsedId <= 0 || typeof version !== 'string' || !version.trim()) return null;
  return { productionId: parsedId, version: version.trim() };
}

export function parseExpectedWorkflowScriptBaselineSource(body: Record<string, unknown>): WorkflowScriptBaselineSource | null {
  if (!Object.prototype.hasOwnProperty.call(body, 'expected_source_production_id')
    || !Object.prototype.hasOwnProperty.call(body, 'expected_source_version')) return null;
  return sourceReference(body.expected_source_production_id, body.expected_source_version);
}

export function matchesWorkflowScriptBaseline(
  current: WorkflowScriptBaseline | null,
  expectedContent: string,
  expectedSource: WorkflowScriptBaselineSource,
) {
  return Boolean(current
    && current.content === expectedContent
    && current.source.productionId === expectedSource.productionId
    && current.source.version === expectedSource.version);
}

async function approvedSourceContent(
  tx: ScriptBaselineTransaction,
  topicId: number,
  source: WorkflowScriptBaselineSource,
) {
  if (!source.productionId || !source.version) return null;
  return tx.queryOne<{
    content: string | null;
    content_markdown: string | null;
  }>(
    `SELECT
       CASE WHEN p.version=? AND p.topic_id=? THEN p.content ELSE ph.content END AS content,
       CASE WHEN p.version=? AND p.topic_id=? THEN p.content_markdown ELSE ph.content_markdown END AS content_markdown
     FROM production p
     LEFT JOIN production_history ph ON ph.production_id=p.id AND ph.version=?
     WHERE p.id=? AND (
       (p.version=? AND p.topic_id=? AND p.status='approved')
       OR (ph.version=? AND ph.status='approved'
         AND (ph.source_topic_id=? OR (ph.source_topic_id IS NULL AND p.topic_id=?)))
     )
     LIMIT 1`,
    [
      source.version, topicId,
      source.version, topicId,
      source.version,
      source.productionId,
      source.version, topicId,
      source.version, topicId, topicId,
    ],
  );
}

/** Resolves the exact body and source visible when the current record was read. */
export async function getWorkflowScriptBaseline(
  tx: ScriptBaselineTransaction,
  topicId: number,
  record: ScriptBaselineRecord,
): Promise<WorkflowScriptBaseline | null> {
  const storedSource = sourceReference(record.script_source_production_id, record.script_source_version);
  if (!storedSource) return null;

  if (record.script_content !== null && record.script_content !== undefined) {
    return { content: String(record.script_content), source: storedSource };
  }

  if (storedSource.productionId && storedSource.version) {
    const source = await approvedSourceContent(tx, topicId, storedSource);
    if (!source) return null;
    return {
      content: String(source.content ?? source.content_markdown ?? ''),
      source: storedSource,
    };
  }

  const latestApprovedSource = await tx.queryOne<{
    id: number;
    version: string;
    content: string | null;
    content_markdown: string | null;
  }>(
    `SELECT id,version,content,content_markdown
     FROM production
     WHERE topic_id=? AND status='approved'
     ORDER BY updated_at DESC LIMIT 1`,
    [topicId],
  );

  if (!latestApprovedSource) return { content: '', source: { productionId: null, version: null } };
  return {
    content: String(latestApprovedSource.content ?? latestApprovedSource.content_markdown ?? ''),
    source: {
      productionId: Number(latestApprovedSource.id),
      version: String(latestApprovedSource.version),
    },
  };
}
