import crypto from 'node:crypto';
import zlib from 'node:zlib';
import bcrypt from 'bcrypt';
import { execute, queryOne, runInTransaction } from '../database/utils.js';
import { creatorInsightService } from './creatorInsights.js';
import { isOfficialCalendarDate, officialCollectionTimeIsValid, officialDailyWindowIsValid, persistDouyinContractV2102, persistNormalizedDouyinSync, type OfficialDailyPeriod } from './douyinDataCenter.js';
import { requireCreatorAgentV1 } from './creatorAgentProtocol.js';
import { resolveCoverUrl } from '../utils/coverResolver.js';
import { CREATOR_SYNC_MAX_PAYLOAD_BYTES, CREATOR_SYNC_MAX_PAYLOAD_MB } from '../utils/limits.js';
import { dateKeyBjt, formatBjtDatabase, isBjtDateKey, parseStoredBjt } from '../../shared/time/index.js';

type JsonRecord = Record<string, unknown>;
type AgentRow = { id: number; user_id: number; platform: string; account_id: string; token_hash: string };
export class CreatorSyncAlreadyRunningError extends Error {
  statusCode = 503;

  constructor() {
    super('该账号正在同步或同步服务暂忙，请稍后重试。');
    this.name = 'CreatorSyncAlreadyRunningError';
  }
}

const CREATOR_SYNC_CLAIM_LEASE_MS = 30 * 60 * 1000;
const DATABASE_NOW_MS = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";

export async function claimCreatorSyncTask(agentId: number, taskId: string, platform: string, account: string, startedAt: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const inserted = await runInTransaction(async (tx) => {
        const operationTime = formatBjtDatabase();
        await tx.execute(`UPDATE creator_sync_tasks SET status='failed',end_time=?,
          error_message=COALESCE(error_message,'同步租约过期，已释放占用'),claimed_at_ms=0
          WHERE platform=? AND account=? AND status='running'
          AND claimed_at_ms <= ${DATABASE_NOW_MS} - ?`, [operationTime, platform, account, CREATOR_SYNC_CLAIM_LEASE_MS]);
        return tx.execute(`INSERT INTO creator_sync_tasks(agent_id,task_id,start_time,platform,account,status,claimed_at_ms)
          VALUES(?,?,?,?,?,'running',${DATABASE_NOW_MS}) ON CONFLICT(agent_id,task_id) DO UPDATE SET
          status='running',start_time=excluded.start_time,end_time=NULL,error_message=NULL,claimed_at_ms=excluded.claimed_at_ms
          WHERE creator_sync_tasks.status <> 'running'`, [agentId, taskId, startedAt, platform, account]);
      });
      if (inserted !== 1) throw new CreatorSyncAlreadyRunningError();
      return;
    } catch (error) {
      const messages: string[] = [];
      const seen = new Set<Error>();
      let cause: unknown = error;
      while (cause instanceof Error && !seen.has(cause)) {
        seen.add(cause);
        messages.push(cause.message);
        cause = (cause as Error & { cause?: unknown }).cause;
      }
      if (messages.some(message => /UNIQUE constraint failed: creator_sync_tasks\.platform, creator_sync_tasks\.account/i.test(message))) {
        throw new CreatorSyncAlreadyRunningError();
      }
      if (!messages.some(message => /SQLITE_(BUSY|LOCKED)|database (?:is )?(?:locked|busy)/i.test(message))) throw error;
      if (attempt === 4) throw new CreatorSyncAlreadyRunningError();
      await new Promise(resolve => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
}

const text = (value: unknown, fallback = '') => value == null ? fallback : String(value);
const number = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
const json = (value: unknown) => JSON.stringify(value ?? {});
const array = (value: unknown, max: number): JsonRecord[] => Array.isArray(value) ? value.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object').slice(0, max) : [];
const key = (token: string) => crypto.createHash('sha256').update(token).digest();
const canonical = (body: JsonRecord) => [body.protocol_version, body.agent_id, body.platform, body.account_id, body.timestamp, body.nonce, body.collected_at, JSON.stringify(body.data)].join('\n');
const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const metricCodes = new Set(['views','likes','comments','shares','favorites','profile_visits','followers_gained','completion_rate','five_second_completion_rate','cover_click_rate','two_second_bounce_rate','watch_time_seconds','sound_wave_amount']);
const accountDailyMetricCodes = new Set(['posts','views','likes','comments','shares','five_second_completion_rate','two_second_bounce_rate','cover_click_rate','watch_time_seconds']);
const requiredAccountDailyMetricCodes = ['posts','views','likes','comments','shares'] as const;
const accountDailyPeriods = new Set(['yesterday','7d','30d']);
const ratioMetricCodes = new Set(['completion_rate','five_second_completion_rate','cover_click_rate','two_second_bounce_rate']);
const dateKey = (value: unknown) => {
  const textValue = text(value);
  const match = textValue.match(/^(\d{4}-\d{2}-\d{2})(?:T|\s|$)/);
  if (!match || !isBjtDateKey(match[1])) return null;
  const parsed = parseStoredBjt(textValue);
  return parsed ? dateKeyBjt(parsed) : null;
};
const fallbackKey = (value: unknown) => /^[a-f0-9]{64}$/i.test(text(value));
const coverUrl = (item: JsonRecord) => resolveCoverUrl({ douyinCoverUrl: item.cover_url ?? item.cover, creatorRawJson: item.raw_json ?? item });
const normalizedOfficialTitle = (value: unknown) => text(value).normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/[^\p{Letter}\p{Number}]+/gu, '');
const optionalNumber = (value: unknown) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const officialDailyMetricNumber = (value: unknown): number | null | undefined => {
  if (value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
};

async function openEnvelope(body: JsonRecord, authorization?: string) {
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const agent = await queryOne<AgentRow>('SELECT id,user_id,platform,account_id,token_hash FROM creator_agents WHERE id=?', [Number(body.agent_id)]);
  if (!token || !agent || !(await bcrypt.compare(token, agent.token_hash))) throw Object.assign(new Error('Agent 身份认证失败'), { statusCode: 401 });
  if (body.platform !== agent.platform || text(body.account_id) !== agent.account_id) throw Object.assign(new Error('Agent 设备或平台账号绑定不匹配'), { statusCode: 403 });
  requireCreatorAgentV1(body, 'data-sync');
  const timestamp = Date.parse(text(body.timestamp));
  const nonce = text(body.nonce);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 5 * 60_000) throw Object.assign(new Error('Agent 请求已过期或本机时间不正确'), { statusCode: 408 });
  if (!isUuid(nonce)) throw Object.assign(new Error('Agent 请求 nonce 无效'), { statusCode: 400 });
  const expected = crypto.createHmac('sha256', token).update(canonical(body)).digest('hex'); const supplied = text(body.signature);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) throw Object.assign(new Error('上传签名验证失败'), { statusCode: 401 });
  try { await execute('INSERT INTO creator_agent_nonces(agent_id,nonce,request_time) VALUES(?,?,?)', [agent.id, nonce, new Date(timestamp).toISOString()]); }
  catch (error) {
    // A busy database is retryable; only the nonce's unique constraint is replay.
    const message = error instanceof Error ? error.message : '';
    if (/UNIQUE constraint failed: creator_agent_nonces\.agent_id, creator_agent_nonces\.nonce/i.test(message)) {
      throw Object.assign(new Error('检测到重复的 Agent 请求'), { statusCode: 409 });
    }
    if (/SQLITE_(BUSY|LOCKED)|database (?:is )?(?:locked|busy)/i.test(message)) throw new CreatorSyncAlreadyRunningError();
    throw error;
  }
  const nonceRetentionCutoff = formatBjtDatabase(Date.now() - 24 * 60 * 60 * 1000);
  await execute('DELETE FROM creator_agent_nonces WHERE created_at < ?', [nonceRetentionCutoff]);
  try { const envelope = body.data as {iv:string;tag:string;ciphertext:string}; const decipher = crypto.createDecipheriv('aes-256-gcm', key(token), Buffer.from(envelope.iv,'base64')); decipher.setAuthTag(Buffer.from(envelope.tag,'base64')); return { agent, payload: JSON.parse(decipher.update(envelope.ciphertext,'base64','utf8') + decipher.final('utf8')) as JsonRecord }; }
  catch { throw Object.assign(new Error('上传数据解密失败'), { statusCode: 400 }); }
}

async function acceptOfficialExportV2(agent: AgentRow, payload: JsonRecord, snapshotTime: string, requestTime: string) {
  if (!officialCollectionTimeIsValid(snapshotTime) || !officialCollectionTimeIsValid(requestTime) || Date.parse(snapshotTime) > Date.parse(requestTime)) {
    throw Object.assign(new Error('官方导出采集时间无效或晚于已签名上传请求时间'), { statusCode: 422 });
  }
  const batchId = text(payload.batch_id);
  const parserVersion = text(payload.parser_version);
  const platformAccountId = text(payload.platform_account_id);
  if (!isUuid(batchId) || !parserVersion || payload.platform !== agent.platform || platformAccountId !== agent.account_id) throw Object.assign(new Error('官方导出数据包字段或账号绑定无效'), { statusCode: 422 });
  if (!Array.isArray(payload.source_files) || payload.source_files.length < 1 || payload.source_files.length > 50) throw Object.assign(new Error('官方导出文件审计数量无效'), { statusCode: 422 });
  const sourceFiles = array(payload.source_files, 50);
  const datasets = payload.datasets && typeof payload.datasets === 'object' ? payload.datasets as JsonRecord : {};
  if ((!Array.isArray(datasets.content_metrics) && datasets.content_metrics !== undefined)
    || (!Array.isArray(datasets.account_daily_metrics) && datasets.account_daily_metrics !== undefined)
    || (!Array.isArray(datasets.income_metrics) && datasets.income_metrics !== undefined)
    || (Array.isArray(datasets.content_metrics) && datasets.content_metrics.length > 5000)
    || (Array.isArray(datasets.account_daily_metrics) && datasets.account_daily_metrics.length > 5000)
    || (Array.isArray(datasets.income_metrics) && datasets.income_metrics.length > 5000)) throw Object.assign(new Error('官方导出指标数量或类型无效'), { statusCode: 422 });
  const contentMetrics = array(datasets.content_metrics, 5000), accountDailyMetrics = array(datasets.account_daily_metrics, 5000), incomeMetrics = array(datasets.income_metrics, 5000);
  if (sourceFiles.some(file => !/^[a-f0-9]{64}$/i.test(text(file.sha256)) || Number(file.size_bytes) < 0 || !text(file.file_type) || !text(file.file_name) || /[\\/]/.test(text(file.file_name)))) throw Object.assign(new Error('官方导出文件审计摘要无效'), { statusCode: 422 });
  const fallbackKeys = new Set<string>();
  for (const item of contentMetrics) {
    const sourceKey = text(item.platform_item_id || item.aweme_id || item.url_item_id || item.source_item_key || item.fallback_source_key);
    if (!sourceKey || !dateKey(item.published_at) || (item.fallback_source_key !== undefined && !fallbackKey(item.fallback_source_key)) || (item.fallback_source_key !== undefined && fallbackKeys.has(text(item.fallback_source_key)))) throw Object.assign(new Error('官方导出作品身份或日期无效'), { statusCode: 422 });
    if (item.fallback_source_key !== undefined) fallbackKeys.add(text(item.fallback_source_key));
    const metrics = item.metrics && typeof item.metrics === 'object' ? item.metrics as JsonRecord : null;
    if (!metrics || Object.keys(metrics).some(code => !metricCodes.has(code) || code === 'sound_wave_amount')) throw Object.assign(new Error('官方导出作品指标无效'), { statusCode: 422 });
  }
  for (const item of incomeMetrics) if (dateKey(item.metric_date) === null || text(item.metric_code) !== 'sound_wave_amount' || text(item.unit) !== 'sound_wave' || !Number.isFinite(Number(item.value))) throw Object.assign(new Error('官方导出收益指标无效'), { statusCode: 422 });
  for (const item of accountDailyMetrics) {
    const period = text(item.period);
    const metrics = item.metrics && typeof item.metrics === 'object' ? item.metrics as JsonRecord : null;
    if (!isOfficialCalendarDate(item.metric_date) || !accountDailyPeriods.has(period) || !metrics || requiredAccountDailyMetricCodes.some(code => !Object.prototype.hasOwnProperty.call(metrics, code))) throw Object.assign(new Error('官方导出账号日指标日期、周期或必填值无效'), { statusCode: 422 });
    for (const [code, value] of Object.entries(metrics)) {
      const numeric = officialDailyMetricNumber(value);
      if (!accountDailyMetricCodes.has(code)
        || numeric === undefined
        || (requiredAccountDailyMetricCodes.includes(code as typeof requiredAccountDailyMetricCodes[number]) && numeric === null)
        || (numeric !== null && (!Number.isFinite(numeric) || (ratioMetricCodes.has(code) && (numeric < 0 || numeric > 1))))) throw Object.assign(new Error('官方导出账号日指标无效'), { statusCode: 422 });
    }
  }
  let dataQuality: { source_rows: number; accepted_rows: number; duplicate_rows: number; rejected_rows: number; warnings: string[] } | undefined;
  if (parserVersion === 'douyin-export-v3') {
    const quality = payload.quality && typeof payload.quality === 'object' ? payload.quality as JsonRecord : null;
    const warnings = quality?.warnings;
    if (!quality || !Array.isArray(warnings) || warnings.length > 200 || warnings.some(warning => typeof warning !== 'string' || warning.length > 120)) {
      throw Object.assign(new Error('官方导出质量摘要无效'), { statusCode: 422 });
    }
    const fatalWarnings = warnings.filter(warning => warning === 'HEADER_UNRECOGNIZED'
      || warning === 'ACCOUNT_DAILY_PERIOD_MISSING'
      || warning === 'ACCOUNT_DAILY_DATE_DUPLICATE'
      || warning === 'ALL_ROWS_REJECTED'
      || warning.startsWith('PARSE_FAILED:'));
    if (fatalWarnings.length > 0) {
      throw Object.assign(new Error('官方导出文件解析未通过质量校验，本批次未入库；请检查导出文件并重新同步。'), { statusCode: 422 });
    }
    const qualityCounts = ['source_rows', 'accepted_rows', 'duplicate_rows', 'rejected_rows'].map(field => quality[field]);
    if (qualityCounts.some(value => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) throw Object.assign(new Error('官方导出质量摘要无效'), { statusCode: 422 });
    const [sourceRows, acceptedRows, duplicateRows, rejectedRows] = qualityCounts as number[];
    const qualityMessages = new Set<string>();
    if (rejectedRows! > 0) qualityMessages.add(`采集器报告 ${rejectedRows} 行未通过解析；本次入库仅包含已接受的行。`);
    if (duplicateRows! > 0) qualityMessages.add(`采集器报告 ${duplicateRows} 行为重复数据。`);
    if (warnings.includes('FALLBACK_IDENTITY_COLLISION')) qualityMessages.add('作品列表存在重复身份记录，相关行已跳过。');
    if (warnings.includes('ACCOUNT_DAILY_DATE_DUPLICATE')) qualityMessages.add('账号日指标存在重复日期记录，相关行已跳过。');
    if (warnings.length > 0 && qualityMessages.size === 0) qualityMessages.add('采集器报告存在解析提示，请核对本机采集诊断。');
    dataQuality = { source_rows: sourceRows!, accepted_rows: acceptedRows!, duplicate_rows: duplicateRows!, rejected_rows: rejectedRows!, warnings: [...qualityMessages] };
    const sourceKeys = new Set(sourceFiles.map(file => `${text(file.dataset_type)}:${text(file.period)}`));
    const required = ['content_list:', 'account_daily:yesterday', 'account_daily:7d', 'account_daily:30d'];
    if (required.some(value => !sourceKeys.has(value))) throw Object.assign(new Error('官方导出文件不完整，需同时包含作品列表及昨天、近7天、近30天'), { statusCode: 422 });
  }
  const periodsToValidate: OfficialDailyPeriod[] = ['yesterday', '7d', '30d'];
  for (const period of periodsToValidate) {
    const periodDates = accountDailyMetrics.filter(item => text(item.period) === period).map(item => item.metric_date);
    if (!officialDailyWindowIsValid(period, periodDates, snapshotTime)) {
      throw Object.assign(new Error(`官方导出 ${period} 周期日期无效：必须是采集日对应的北京时间完整自然日窗口`), { statusCode: 422 });
    }
  }
  const operationTime = formatBjtDatabase();
  return runInTransaction(async tx => {
    await tx.execute(`INSERT INTO creator_platform_accounts(user_id,platform,platform_uid,status) VALUES(?,?,?,'active') ON CONFLICT(user_id,platform,platform_uid) DO NOTHING`, [agent.user_id, agent.platform, agent.account_id]);
    const account = await tx.queryOne<{id:number}>('SELECT id FROM creator_platform_accounts WHERE user_id=? AND platform=? AND platform_uid=?', [agent.user_id, agent.platform, agent.account_id]);
    if (!account) throw new Error('官方导出账号写入失败');
    const existing = await tx.queryOne<{result_json:string}>('SELECT result_json FROM creator_ingest_batches WHERE agent_id=? AND batch_id=?', [agent.id, batchId]);
    if (existing) return { success: true, batch_id: batchId, duplicate_batch: true, ...(JSON.parse(existing.result_json) as JsonRecord) };
    await tx.execute(`INSERT INTO creator_ingest_batches(agent_id,batch_id,account_id,parser_version) VALUES(?,?,?,?)`, [agent.id,batchId,account.id,parserVersion]);
    const batch = await tx.queryOne<{id:number}>('SELECT id FROM creator_ingest_batches WHERE agent_id=? AND batch_id=?', [agent.id,batchId]); if (!batch) throw new Error('批次创建失败');
    for (const file of sourceFiles) await tx.execute('INSERT INTO creator_ingest_files(batch_id,sha256,file_type,file_name,size_bytes,dataset_type,source_period) VALUES(?,?,?,?,?,?,?)', [batch.id,text(file.sha256),text(file.file_type),text(file.file_name),Number(file.size_bytes),text(file.dataset_type)||null,text(file.period)||null]);
    const contentCandidates = await tx.queryAll<{ id:number; platform_item_id:string; title:string; publish_time:string | null; play_count:number; like_count:number; comment_count:number; share_count:number; favorite_count:number; play_duration:number; completion_rate:number; cover_click_rate:number }>(`SELECT i.id,i.platform_item_id,i.title,i.publish_time,
      COALESCE(m.play_count,0) play_count,COALESCE(m.like_count,0) like_count,COALESCE(m.comment_count,0) comment_count,
      COALESCE(m.share_count,0) share_count,COALESCE(m.favorite_count,0) favorite_count,COALESCE(m.play_duration,0) play_duration,
      COALESCE(m.completion_rate,0) completion_rate,COALESCE(m.cover_click_rate,0) cover_click_rate
      FROM creator_content_items i LEFT JOIN creator_content_metrics m ON m.id=(SELECT id FROM creator_content_metrics WHERE content_id=i.id ORDER BY snapshot_time DESC,id DESC LIMIT 1)
      WHERE i.account_id=?`, [account.id]);
    const douyinAccount = await tx.queryOne<{ id:number }>('SELECT id FROM douyin_accounts WHERE creator_account_id=? ORDER BY last_sync_time DESC,id DESC LIMIT 1', [account.id]);
    const workCandidates = douyinAccount ? await tx.queryAll<{ id:number; aweme_id:string; title:string; publish_time:string | null; play_count:number; like_count:number; comment_count:number; share_count:number; collect_count:number; completion_rate:number }>('SELECT id,aweme_id,title,publish_time,play_count,like_count,comment_count,share_count,collect_count,completion_rate FROM douyin_works WHERE account_id=?', [douyinAccount.id]) : [];
    const latestContent = await tx.queryOne<{collected_at:string}>('SELECT collected_at FROM creator_official_metrics WHERE account_id=? AND source_item_key IS NOT NULL ORDER BY collected_at DESC,id DESC LIMIT 1', [account.id]);
    const staleContentBatch = Boolean(latestContent && Date.parse(latestContent.collected_at) > Date.parse(snapshotTime));
    let inserted=0, updated=0, unchanged=0, rejected=0, staleIgnored=0, dailyInserted=0, dailyUpdated=0, dailyUnchanged=0, reconciledContentRows=0, reconciledWorkRows=0, unmatchedContentRows=0, ambiguousContentRows=0;
    const store = async (sourceItemKey: string | null, metricDate: string, metricCode: string, value: unknown, unit: string, sha: string) => {
      if (!metricDate || !metricCode || value === null || value === undefined || !sha) { rejected++; return; }
      const valueText=text(value), previous=await tx.queryOne<{value_text:string;collected_at:string}>('SELECT value_text,collected_at FROM creator_official_metrics WHERE account_id=? AND source_item_key IS ? AND metric_date=? AND metric_code=?',[account.id,sourceItemKey,metricDate,metricCode]);
      if (previous && Date.parse(previous.collected_at) > Date.parse(snapshotTime)) { staleIgnored++; return; }
      if (previous?.value_text === valueText) {
        await tx.execute('UPDATE creator_official_metrics SET source_file_sha256=?,parser_version=?,collected_at=?,updated_at=? WHERE account_id=? AND source_item_key IS ? AND metric_date=? AND metric_code=?', [sha,parserVersion,snapshotTime,operationTime,account.id,sourceItemKey,metricDate,metricCode]);
        unchanged++;
        return;
      }
      const numeric=Number(value); await tx.execute(`INSERT INTO creator_official_metrics(account_id,source_item_key,metric_date,metric_code,value_text,value_number,unit,source_type,source_file_sha256,parser_version,collected_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,source_item_key,metric_date,metric_code) DO UPDATE SET value_text=excluded.value_text,value_number=excluded.value_number,unit=excluded.unit,source_type=excluded.source_type,source_file_sha256=excluded.source_file_sha256,parser_version=excluded.parser_version,collected_at=excluded.collected_at,updated_at=?`,[account.id,sourceItemKey,metricDate,metricCode,valueText,Number.isFinite(numeric)?numeric:null,unit,'official_export',sha,parserVersion,snapshotTime,operationTime]);
      if (previous) updated++; else inserted++;
    };
    const defaultSha=text(sourceFiles[0]?.sha256);
    const sourceSha = (datasetType: string, period = '') => text(sourceFiles.find(file => text(file.dataset_type) === datasetType && text(file.period) === period)?.sha256, defaultSha);
    const contentSha = sourceSha('content_list');
    for (const item of contentMetrics) {
      const date=dateKey(item.published_at)!;
      const sourceItemKey=text(item.platform_item_id||item.aweme_id||item.url_item_id||item.source_item_key||item.fallback_source_key);
      const metrics=item.metrics as JsonRecord;
      for(const [code,value] of Object.entries(metrics)) await store(sourceItemKey,date,code,value,code.includes('rate')?'ratio':'count',contentSha);

      if (staleContentBatch) continue;

      const titleKey = normalizedOfficialTitle(item.title);
      const sameWork = <T extends { title:string; publish_time:string | null }>(candidate:T) => normalizedOfficialTitle(candidate.title) === titleKey && dateKey(candidate.publish_time) === date;
      const matchedContents = contentCandidates.filter((candidate) => sourceItemKey && candidate.platform_item_id === sourceItemKey).length
        ? contentCandidates.filter((candidate) => candidate.platform_item_id === sourceItemKey)
        : titleKey ? contentCandidates.filter(sameWork) : [];
      const matchedWorks = workCandidates.filter((candidate) => sourceItemKey && candidate.aweme_id === sourceItemKey).length
        ? workCandidates.filter((candidate) => candidate.aweme_id === sourceItemKey)
        : titleKey ? workCandidates.filter(sameWork) : [];
      if (!matchedContents.length && !matchedWorks.length) { unmatchedContentRows++; continue; }
      if (matchedContents.length > 1 || matchedWorks.length > 1) { ambiguousContentRows++; continue; }
      const views=optionalNumber(metrics.views), likes=optionalNumber(metrics.likes), comments=optionalNumber(metrics.comments), shares=optionalNumber(metrics.shares), favorites=optionalNumber(metrics.favorites);
      const watchTime=optionalNumber(metrics.watch_time_seconds), completion=optionalNumber(metrics.completion_rate), coverClick=optionalNumber(metrics.cover_click_rate);
      const metricRaw = json({ source: 'douyin_official_export', batch_id: batchId, source_item_key: sourceItemKey, metrics });
      for (const candidate of matchedContents) {
        await tx.execute(`INSERT INTO creator_content_metrics(content_id,snapshot_time,play_count,like_count,comment_count,share_count,favorite_count,play_duration,completion_rate,cover_click_rate,raw_json)
          VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(content_id,snapshot_time) DO UPDATE SET play_count=excluded.play_count,like_count=excluded.like_count,comment_count=excluded.comment_count,share_count=excluded.share_count,favorite_count=excluded.favorite_count,play_duration=excluded.play_duration,completion_rate=excluded.completion_rate,cover_click_rate=excluded.cover_click_rate,raw_json=excluded.raw_json`,
        [candidate.id,snapshotTime,views??candidate.play_count,likes??candidate.like_count,comments??candidate.comment_count,shares??candidate.share_count,favorites??candidate.favorite_count,watchTime??candidate.play_duration,completion??candidate.completion_rate,coverClick??candidate.cover_click_rate,metricRaw]);
        reconciledContentRows++;
      }
      for (const candidate of matchedWorks) {
        const nextPlay=views??candidate.play_count, nextLikes=likes??candidate.like_count, nextComments=comments??candidate.comment_count, nextShares=shares??candidate.share_count, nextCollects=favorites??candidate.collect_count;
        const interactionRate=nextPlay>0?(nextLikes+nextComments+nextShares+nextCollects)/nextPlay:0;
        await tx.execute('UPDATE douyin_works SET play_count=?,like_count=?,comment_count=?,share_count=?,collect_count=?,completion_rate=?,interaction_rate=?,updated_at=? WHERE id=?', [nextPlay,nextLikes,nextComments,nextShares,nextCollects,completion??candidate.completion_rate,interactionRate,operationTime,candidate.id]);
        await tx.execute(`INSERT INTO douyin_work_snapshots(work_id,snapshot_time,play_count,like_count,comment_count,share_count,collect_count,completion_rate,interaction_rate,source_type,source_file_sha256,has_play_count,has_like_count,has_comment_count,has_share_count)
          VALUES(?,?,?,?,?,?,?,?,?,'douyin_official_export',?,?,?,?,?) ON CONFLICT(work_id,snapshot_time) DO UPDATE SET play_count=excluded.play_count,like_count=excluded.like_count,comment_count=excluded.comment_count,share_count=excluded.share_count,collect_count=excluded.collect_count,completion_rate=excluded.completion_rate,interaction_rate=excluded.interaction_rate,source_type=excluded.source_type,source_file_sha256=excluded.source_file_sha256,has_play_count=excluded.has_play_count,has_like_count=excluded.has_like_count,has_comment_count=excluded.has_comment_count,has_share_count=excluded.has_share_count`,
        [candidate.id,snapshotTime,nextPlay,nextLikes,nextComments,nextShares,nextCollects,completion??candidate.completion_rate,interactionRate,contentSha,Number(views !== null),Number(likes !== null),Number(comments !== null),Number(shares !== null)]);
        reconciledWorkRows++;
      }
    }
    for (const item of accountDailyMetrics) {
      const metricDate = dateKey(item.metric_date)!;
      const period = text(item.period);
      const sha = sourceSha('account_daily', period);
      for (const [code, value] of Object.entries(item.metrics as JsonRecord)) {
        const unit = ratioMetricCodes.has(code) ? 'ratio' : code === 'watch_time_seconds' ? 'seconds' : 'count';
        const valueText = text(value);
        const valueNumber = officialDailyMetricNumber(value)!;
        await tx.execute(`INSERT INTO creator_official_daily_metric_observations(
            account_id,batch_id,source_kind,metric_date,source_period,metric_code,value_text,value_number,unit,
            source_file_sha256,parser_version,collected_at
          ) VALUES(?,?,'official_batch',?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
        [account.id,batch.id,metricDate,period,code,valueText,valueNumber,unit,sha,parserVersion,new Date(snapshotTime).toISOString()]);
        const previous = await tx.queryOne<{value_text:string;collected_at:string}>('SELECT value_text,collected_at FROM creator_official_daily_metrics WHERE account_id=? AND metric_date=? AND source_period=? AND metric_code=?', [account.id,metricDate,period,code]);
        if (previous && Date.parse(previous.collected_at) > Date.parse(snapshotTime)) { staleIgnored++; continue; }
        if (previous?.value_text === valueText) dailyUnchanged++; else if (previous) dailyUpdated++; else dailyInserted++;
        await tx.execute(`INSERT INTO creator_official_daily_metrics(account_id,metric_date,source_period,metric_code,value_text,value_number,unit,source_file_sha256,parser_version,collected_at)
          VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,metric_date,source_period,metric_code) DO UPDATE SET value_text=excluded.value_text,value_number=excluded.value_number,unit=excluded.unit,source_file_sha256=excluded.source_file_sha256,parser_version=excluded.parser_version,collected_at=excluded.collected_at,updated_at=?`,
        [account.id,metricDate,period,code,valueText,valueNumber,unit,sha,parserVersion,snapshotTime,operationTime]);
      }
    }
    for (const item of incomeMetrics) await store(null,dateKey(item.metric_date)!,text(item.metric_code),item.value,text(item.unit),sourceSha('income'));
    if (douyinAccount && contentMetrics.length && !staleContentBatch) {
      const officialTotal = (code:string) => contentMetrics.reduce((sum,item) => sum + Number((item.metrics as JsonRecord | undefined)?.[code] || 0), 0);
      await tx.execute(`INSERT INTO douyin_daily_snapshots(account_id,snapshot_date,fans_count,fans_count_available,works_count,play_count,like_count,comment_count,share_count)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,snapshot_date) DO UPDATE SET fans_count=CASE WHEN excluded.fans_count_available=1 THEN excluded.fans_count ELSE douyin_daily_snapshots.fans_count END,fans_count_available=MAX(douyin_daily_snapshots.fans_count_available,excluded.fans_count_available),works_count=excluded.works_count,play_count=excluded.play_count,like_count=excluded.like_count,comment_count=excluded.comment_count,share_count=excluded.share_count`,
      // The official works export contains no account fan total. Never turn a
      // previously observed account value into a new dated fan observation.
      [douyinAccount.id,dateKey(snapshotTime),0,0,contentMetrics.length,officialTotal('views'),officialTotal('likes'),officialTotal('comments'),officialTotal('shares')]);
    }
    if (douyinAccount) await tx.execute('UPDATE douyin_accounts SET last_sync_time=?,updated_at=? WHERE id=?', [snapshotTime,operationTime,douyinAccount.id]);
    const warnings = [
      ...(unmatchedContentRows ? [`${unmatchedContentRows} 条官方作品未找到标题与发布日期完全一致的本地记录，已保留官方汇总但未覆盖作品明细`] : []),
      ...(ambiguousContentRows ? [`${ambiguousContentRows} 条官方作品存在多个标题与发布日期相同的本地候选，已保留官方汇总并等待人工确认`] : []),
    ];
    const result={result:{inserted,updated,unchanged,rejected,stale_ignored:staleIgnored,daily_inserted:dailyInserted,daily_updated:dailyUpdated,daily_unchanged:dailyUnchanged,reconciled_content_rows:reconciledContentRows,reconciled_work_rows:reconciledWorkRows,unmatched_content_rows:unmatchedContentRows,ambiguous_content_rows:ambiguousContentRows},warnings,...(dataQuality ? { data_quality: dataQuality } : {})}; await tx.execute('UPDATE creator_ingest_batches SET result_json=?,updated_at=? WHERE id=?',[JSON.stringify(result),operationTime,batch.id]);
    return {success:true,batch_id:batchId,duplicate_batch:false,...result};
  });
}

export async function acceptCreatorDataSync(body: JsonRecord, authorization?: string) {
  if (Buffer.byteLength(JSON.stringify(body)) > CREATOR_SYNC_MAX_PAYLOAD_BYTES) throw Object.assign(new Error(`Creator Agent 同步数据包超过 ${CREATOR_SYNC_MAX_PAYLOAD_MB}MB 限制`), { statusCode: 413 });
  const { agent, payload } = await openEnvelope(body, authorization);
  if (payload.schema_version === 2) return acceptOfficialExportV2(agent, payload, text(body.collected_at), text(body.timestamp));
  if (payload.schema_version !== undefined && payload.schema_version !== 1) throw Object.assign(new Error('Creator Agent 数据协议版本不兼容'), { statusCode: 422 });
  if (payload.platform !== agent.platform) throw Object.assign(new Error('同步数据平台与 Agent 绑定不匹配'), { statusCode: 403 });
  const account = payload.account && typeof payload.account === 'object' ? payload.account as JsonRecord : {};
  const platformUid = text(account.platform_uid || account.uid || agent.account_id); if (platformUid !== agent.account_id) throw Object.assign(new Error('同步账号与 Agent 绑定不匹配'), { statusCode: 403 });
  const snapshotTime = text(body.collected_at, new Date().toISOString()); const syncTask = payload.sync_task && typeof payload.sync_task === 'object' ? payload.sync_task as JsonRecord : {};
  const taskId = text(syncTask.task_id, crypto.randomUUID());
  await claimCreatorSyncTask(agent.id, taskId, agent.platform, platformUid, text(syncTask.start_time,snapshotTime));
  if (payload.contract_version === '2.10.2') {
    const modules: Record<string, 'success' | 'failed'> = { douyin_contract: 'failed' };
    const errors: Record<string, string> = {};
    let result: Awaited<ReturnType<typeof persistDouyinContractV2102>> | null = null;
    let completedAt: string | undefined;
    try {
      result = await persistDouyinContractV2102(agent, payload, snapshotTime, taskId);
      modules.douyin_contract = 'success';
      completedAt = formatBjtDatabase();
      await execute('UPDATE creator_agents SET last_active_at=? WHERE id=?', [completedAt, agent.id]);
    } catch (error) {
      errors.douyin_contract = error instanceof Error ? error.message : String(error);
    }
    const finishedAt = completedAt ?? formatBjtDatabase();
    const finished = await finishTask(agent.id, taskId, modules, errors, snapshotTime, result?.creator_account_id || 0, {
      contract_version: '2.10.2',
      snapshot_id: result?.snapshot_id || text(payload.snapshot_id || syncTask.snapshot_id),
      collection_mode: text(payload.collection_mode || syncTask.collection_mode, 'full_snapshot'),
      works: result?.works || 0,
      duplicate: result?.duplicate || false,
      summary: result?.summary || {},
    }, finishedAt);
    if (!result) throw Object.assign(new Error(errors.douyin_contract || 'v2.10.2 同步失败'), { statusCode: 400, result: finished });
    return finished;
  }
  const modules:Record<string,'success'|'failed'>={account:'failed',works:'failed',metrics:'failed',trends:'failed',account_metrics:'failed',fans:'failed',raw:'failed',page_schema:'failed',douyin_business:'failed',insights:'failed'}; const errors:Record<string,string>={};
  const attempt = async (name:string, run:()=>Promise<void>) => { try { await run(); modules[name]='success'; } catch(error) { modules[name]='failed'; errors[name]=error instanceof Error?error.message:String(error); } };
  let accountId = 0;
  const accountUpdatedAt = formatBjtDatabase();
  await attempt('account', async()=>runInTransaction(async tx=>{await tx.execute(`INSERT INTO creator_platform_accounts(user_id,platform,platform_uid,nickname,avatar,account_name,status,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,platform,platform_uid) DO UPDATE SET nickname=excluded.nickname,avatar=excluded.avatar,account_name=excluded.account_name,status=excluded.status,updated_at=?`,[agent.user_id,agent.platform,platformUid,text(account.nickname),text(account.avatar),text(account.account_name||account.nickname),text(account.status,'active'),accountUpdatedAt,accountUpdatedAt]);const row=await tx.queryOne<{id:number}>('SELECT id FROM creator_platform_accounts WHERE user_id=? AND platform=? AND platform_uid=?',[agent.user_id,agent.platform,platformUid]);if(!row)throw new Error('账号写入失败');accountId=row.id;await tx.execute(`INSERT INTO creator_account_access(account_id,user_id,access_level) VALUES(?,?,'manage') ON CONFLICT(account_id,user_id) DO UPDATE SET access_level='manage'`,[accountId,agent.user_id]);}));
  if (!accountId) { for(const name of Object.keys(modules).filter(name=>name!=='account')) errors[name]='账号模块失败，已跳过'; return finishTask(agent.id,taskId,modules,errors,snapshotTime,accountId); }
  const contents=array(payload.contents,5000),metrics=array(payload.metrics,20000),trends=array(payload.trends,50000),rawRecords=array(payload.raw_records,10000),schemas=array(payload.page_schemas,10000);
  await attempt('works',async()=>runInTransaction(async tx=>{for(const item of contents){const itemId=text(item.platform_item_id||item.item_id);if(!itemId)continue;await tx.execute(`INSERT INTO creator_content_items(account_id,platform,platform_item_id,title,cover_url,publish_time,duration,status,raw_json) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,platform,platform_item_id) DO UPDATE SET title=excluded.title,cover_url=CASE WHEN trim(excluded.cover_url)<>'' THEN excluded.cover_url ELSE creator_content_items.cover_url END,publish_time=excluded.publish_time,duration=excluded.duration,status=excluded.status,raw_json=excluded.raw_json`,[accountId,agent.platform,itemId,text(item.title),coverUrl(item),text(item.publish_time||item.published_at)||null,number(item.duration),text(item.status),json(item.raw_json??item)]);}}));
  await attempt('metrics',async()=>runInTransaction(async tx=>{for(const item of metrics){const row=await tx.queryOne<{id:number}>('SELECT id FROM creator_content_items WHERE account_id=? AND platform_item_id=?',[accountId,text(item.platform_item_id||item.item_id)]);if(!row)continue;await tx.execute(`INSERT INTO creator_content_metrics(content_id,snapshot_time,play_count,like_count,comment_count,share_count,favorite_count,play_duration,completion_rate,cover_click_rate,raw_json) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(content_id,snapshot_time) DO NOTHING`,[row.id,text(item.snapshot_time,snapshotTime),number(item.play_count),number(item.like_count),number(item.comment_count),number(item.share_count),number(item.favorite_count||item.collect_count),number(item.play_duration),number(item.completion_rate),number(item.cover_click_rate),json(item.raw_json??item)]);}}));
  await attempt('trends',async()=>runInTransaction(async tx=>{for(const item of trends){const row=await tx.queryOne<{id:number}>('SELECT id FROM creator_content_items WHERE account_id=? AND platform_item_id=?',[accountId,text(item.platform_item_id||item.item_id)]);if(row&&text(item.metric_name))await tx.execute('INSERT OR IGNORE INTO creator_content_trends(content_id,metric_name,metric_value,record_time) VALUES(?,?,?,?)',[row.id,text(item.metric_name),number(item.metric_value),text(item.record_time,snapshotTime)]);}}));
  const accountMetrics=payload.account_metrics&&typeof payload.account_metrics==='object'?payload.account_metrics as JsonRecord:{};
  await attempt('account_metrics',async()=>runInTransaction(async tx=>{await tx.execute(`INSERT INTO creator_account_metrics(account_id,snapshot_time,fans_count,play_count,interaction_count,profile_visit_count,growth_json,raw_json) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account_id,snapshot_time) DO NOTHING`,[accountId,text(accountMetrics.snapshot_time,snapshotTime),number(accountMetrics.fans_count),number(accountMetrics.play_count),number(accountMetrics.interaction_count),number(accountMetrics.profile_visit_count),json(accountMetrics.growth_json),json(accountMetrics.raw_json??accountMetrics)]);}));
  const fansValid=payload.fans===undefined||(Boolean(payload.fans)&&typeof payload.fans==='object'&&!Array.isArray(payload.fans));const fans=fansValid&&payload.fans?payload.fans as JsonRecord:{};
  await attempt('fans',async()=>{if(!fansValid)throw new Error('fans 模块格式无效');if(!Object.keys(fans).length)throw new Error('未采集到粉丝画像');await runInTransaction(async tx=>{await tx.execute(`INSERT INTO creator_fans_portraits(account_id,snapshot_time,gender_json,age_json,city_json,province_json,interest_json,active_time_json,raw_json) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,snapshot_time) DO NOTHING`,[accountId,text(fans.snapshot_time,snapshotTime),json(fans.gender_json||fans.gender),json(fans.age_json||fans.age),json(fans.city_json||fans.city),json(fans.province_json||fans.province),json(fans.interest_json||fans.interest),json(fans.active_time_json||fans.active_time),json(fans.raw_json??fans)]);});});
  await attempt('raw', async () => {
    if (!rawRecords.length) throw new Error('未收到原始采集记录');
    await runInTransaction(async (tx) => {
      for (const item of rawRecords) {
        const raw = json(item.response_json ?? item.response);
        const hash = crypto.createHash('sha256').update([agent.platform, text(item.page_type || item.page), text(item.api_url || item.url), text(item.method, 'GET'), raw].join('\n')).digest('hex');
        const compressed = zlib.gzipSync(raw).toString('base64');
        await tx.execute(`INSERT OR IGNORE INTO creator_api_raw_records(user_id,agent_id,platform,page_type,api_url,method,response_json,created_at,hash,compression) VALUES(?,?,?,?,?,?,?,?,?,'gzip')`, [agent.user_id, agent.id, agent.platform, text(item.page_type || item.page, 'unknown'), text(item.api_url || item.url), text(item.method, 'GET').toUpperCase(), compressed, text(item.created_at || item.captured_at, snapshotTime), hash]);
      }
    });
  });
  const pageSchemaUpdatedAt = formatBjtDatabase();
  await attempt('page_schema',async()=>runInTransaction(async tx=>{for(const item of schemas)await tx.execute(`INSERT INTO creator_page_schema(page,tab,api,fields,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(page,tab,api) DO UPDATE SET fields=excluded.fields,updated_at=?`,[text(item.page),text(item.tab),text(item.api),json(item.fields),pageSchemaUpdatedAt,pageSchemaUpdatedAt]);}));
  await attempt('douyin_business',async()=>{await persistNormalizedDouyinSync(agent,payload,snapshotTime,taskId);});
  await attempt('insights',async()=>{await creatorInsightService.generate(accountId);});
  const completedAt = formatBjtDatabase();
  await execute('UPDATE creator_agents SET last_active_at=? WHERE id=?',[completedAt,agent.id]);
  return finishTask(agent.id,taskId,modules,errors,snapshotTime,accountId,{contents:contents.length,metrics:metrics.length,trends:trends.length,raw_records:rawRecords.length},completedAt);
}

export const acceptCreatorDataSyncV291 = acceptCreatorDataSync;

async function finishTask(agentId:number,taskId:string,modules:Record<string,'success'|'failed'>,errors:Record<string,string>,snapshotTime:string,accountId:number,counts:JsonRecord={},finishedAt=formatBjtDatabase()){const successCount=Object.values(modules).filter(v=>v==='success').length;const failedCount=Object.keys(modules).length-successCount;const status=failedCount===0?'success':successCount===0?'failed':'partial_success';await execute('UPDATE creator_sync_tasks SET end_time=?,status=?,success_count=?,failed_count=?,error_message=?,module_status_json=?,claimed_at_ms=0 WHERE agent_id=? AND task_id=?',[finishedAt,status,successCount,failedCount,Object.values(errors).join('; ')||null,JSON.stringify(modules),agentId,taskId]);return{success:successCount>0,status,success_count:successCount,failed_count:failedCount,modules,errors,snapshot_time:snapshotTime,account_id:accountId,...counts};}
