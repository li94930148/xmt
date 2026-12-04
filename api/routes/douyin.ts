import express from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth.js';
import { noStoreResponse } from '../middleware/no-store.js';
import { requirePermission } from '../middleware/permissions.js';
import { createAuthorizationUrl, completeAuthorization } from '../services/douyin/auth.service.js';
import { receiveWebhook, verifyWebhook } from '../services/douyin/webhook.service.js';
import { beijingNow, queryAll, queryOne, execute } from '../database/utils.js';
import { sendCompatibleApiError, sendSuccess } from '../utils/response.js';
import { apiLogger } from '../observability/logger.js';
const router = createAsyncRouter();
router.use(noStoreResponse);

const sendAuthorizationUrl = (req: express.Request, res: express.Response) => {
  try {
    return sendSuccess(res, { authorization_url: createAuthorizationUrl(req.user!.id) });
  } catch (error) {
    apiLogger.warn({ module: 'douyin', operation: 'authorization_url', error: { code: 'DOUYIN_AUTH_UNAVAILABLE', name: error instanceof Error ? error.name : typeof error } }, 'api.douyin.authorization_unavailable');
    // Keep this known-safe 503 code while avoiding the legacy `error` field,
    // which the global 5xx sanitizer intentionally treats as an exception.
    return res.status(503).json({ success: false, message: '抖音授权服务暂不可用', code: 'DOUYIN_AUTH_UNAVAILABLE' });
  }
};
for (const path of ['/oauth/url', '/auth/url']) router.get(path, authenticate, requirePermission('douyin:account'), sendAuthorizationUrl);
router.get('/oauth/callback', async (req, res) => { const { code,state,error } = req.query; if (error || !code || !state) return res.status(400).send('抖音授权未完成。'); try { const result = await completeAuthorization(String(code),String(state)); res.send(`抖音账号绑定成功（账号 #${result.accountId}）。请关闭此窗口返回 XMT。`); } catch (cause) { apiLogger.warn({ module: 'douyin', operation: 'oauth_callback', error: { code: 'DOUYIN_OAUTH_CALLBACK_FAILED', name: cause instanceof Error ? cause.name : typeof cause } }, 'api.douyin.oauth_callback_failed'); return res.status(400).send('抖音账号绑定失败，请返回 XMT 后重试。'); } });
router.get('/accounts', authenticate, requirePermission('douyin:view'), async (req,res) => { const ownOnly=req.user!.role!=='admin'&&req.user!.role!=='director'; return sendSuccess(res,await queryAll(`SELECT id,user_id,open_id,union_id,nickname,avatar,expires_at,status,douyin_data_source,auth_type,created_at,updated_at,(SELECT MAX(created_at) FROM douyin_sync_logs l WHERE l.account_id=douyin_accounts.id) last_sync_at FROM douyin_accounts WHERE open_id IS NOT NULL ${ownOnly?'AND user_id=?':''} ORDER BY updated_at DESC,created_at DESC`,ownOnly?[req.user!.id]:[])); });
router.post('/accounts/bind', authenticate, requirePermission('douyin:account'), sendAuthorizationUrl);
router.delete('/accounts/:id', authenticate, requirePermission('douyin:account'), async (req,res) => { const row=await queryOne<{user_id:number}>('SELECT user_id FROM douyin_accounts WHERE id=?',[req.params.id]); if(!row)return sendCompatibleApiError(res,'账号不存在',404,'RESOURCE_NOT_FOUND'); if(req.user!.role!=='admin'&&req.user!.role!=='director'&&row.user_id!==req.user!.id)return sendCompatibleApiError(res,'无权解绑该账号',403,'PERMISSION_DENIED'); await execute(`UPDATE douyin_accounts SET status='revoked',access_token_encrypt=NULL,refresh_token_encrypt=NULL,updated_at=? WHERE id=?`,[beijingNow(),req.params.id]); return res.status(204).end(); });
for(const path of ['/videos','/statistics','/dashboard'])router.get(path,authenticate,(_req,res)=>sendCompatibleApiError(res,'运营数据已统一由 Creator Agent 采集',410,'ENDPOINT_DEPRECATED'));
for(const path of ['/sync','/sync/account','/sync/videos','/sync/statistics'])router.post(path,authenticate,requirePermission('douyin:sync'),(_req,res)=>sendCompatibleApiError(res,'官方 API 运营数据同步已停用，请使用 Creator Agent',410,'ENDPOINT_DEPRECATED'));
router.post('/webhook', async(req,res)=>{const raw=(req as express.Request&{rawBody?:Buffer}).rawBody?.toString('utf8')||JSON.stringify(req.body??{});let event:Record<string,unknown>;try{event=JSON.parse(raw);}catch{return res.status(400).json({message:'Webhook 请求体不是合法 JSON'});}if(event.event==='verify_webhook')return res.status(200).json({challenge:(event.content as {challenge?:unknown}|undefined)?.challenge});if(!verifyWebhook(raw,req.header('X-Douyin-Signature')||undefined))return res.status(401).json({message:'Webhook 验签失败'});const result=await receiveWebhook(event);res.status(result.duplicate?200:202).json({accepted:!result.duplicate,duplicate:result.duplicate});});
export default router;
