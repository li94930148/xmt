import express from 'express';
import { readSystemRuntimeConfig } from '../config/system-runtime.js';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth.js';
import { acknowledgeCreatorAgentBindResult, bindCreatorAgent, createCreatorAgentBindingCode, getCreatorAgentBindingCodeRecovery, getCreatorCenterData, heartbeatCreatorAgent, registerCreatorAgent } from '../services/creatorAgent.js';
import { getUnifiedCreatorCenterData } from '../services/creatorDataCenter.js';
import { acceptCreatorDataSync, CreatorSyncAlreadyRunningError } from '../services/creatorSyncV291.js';
import { creatorInsightService, getCreatorInsights } from '../services/creatorInsights.js';
import { canManageCreatorAccount, grantCreatorAccountAccess } from '../services/creatorAccess.js';
import { canManageCreatorData, resolveManageScope, resolveViewScope } from '../services/creatorDataVisibility.js';
import { requirePermission, userHasPermission } from '../middleware/permissions.js';
import { noStoreResponse } from '../middleware/no-store.js';
import { creatorAnalyticsService, type ReportType } from '../services/creatorAnalytics.js';
import { getDouyinDashboard, getDouyinManagedCover, getDouyinSyncLogs, getDouyinTrends, getDouyinWorkDetail, getDouyinWorkReview, getDouyinWorks } from '../services/douyinDataCenter.js';
import { attachCreatorTopicSuggestionFeedback, saveCreatorTopicSuggestionFeedback } from '../services/creatorTopicSuggestionFeedback.js';
import { queryAll } from '../database/utils.js';
import { sendCompatibleApiError, sendSafeServerError, sendSuccess } from '../utils/response.js';
import { formatBjtDatabase } from '../../shared/time/index.js';
const router=createAsyncRouter();
const creatorError = (res: express.Response, error: unknown, fallback: string, defaultStatus = 500) => {
  if (error instanceof CreatorSyncAlreadyRunningError) {
    return sendCompatibleApiError(res.set('Retry-After', '5'), error.message, 503, 'CREATOR_SYNC_BUSY');
  }
  const candidate = Number((error as { statusCode?: unknown })?.statusCode ?? defaultStatus);
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate < 500 ? candidate : 500;
  if (status >= 500) return sendSafeServerError(res, fallback, 'creator-agent:request', error);
  const message = error instanceof Error ? error.message : fallback;
  const code = status === 403 ? 'PERMISSION_DENIED' : status === 404 ? 'RESOURCE_NOT_FOUND' : status === 409 ? 'CONFLICT' : 'VALIDATION_ERROR';
  return sendCompatibleApiError(res, message, status, code);
};
const requestedPlatformUid = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const resolveCreatorViewScope = (role: string, platformUid?: string) => resolveViewScope(role,'douyin',platformUid);
const resolveCreatorManageScope = (role: string, platformUid?: string) => resolveManageScope(role,'douyin',platformUid);
const creatorBadRequest = (res: express.Response, message: string) => sendCompatibleApiError(res, message, 400, 'VALIDATION_ERROR');
const creatorForbidden = (res: express.Response, message: string) => sendCompatibleApiError(res, message, 403, 'PERMISSION_DENIED');
const creatorNotFound = (res: express.Response, message: string) => sendCompatibleApiError(res, message, 404, 'RESOURCE_NOT_FOUND');
const creatorConflict = (res: express.Response, message: string) => sendCompatibleApiError(res, message, 409, 'CONFLICT');
const noStoreBindingCodeResponse: express.RequestHandler = (_req,res,next) => { res.set('Cache-Control','no-store, max-age=0'); next(); };
const creatorBindingRecoveryError = (res:express.Response,error:unknown,fallback:string) => {
  const status=Number((error as {statusCode?:unknown})?.statusCode);
  if(status===503)return sendCompatibleApiError(res,error instanceof Error?error.message:fallback,503,'CREATOR_BINDING_RECOVERY_UNAVAILABLE');
  return creatorError(res,error,fallback);
};
router.get('/status',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(_req,res)=>{try{const heartbeatCutoff=formatBjtDatabase(Date.now()-2*60*1000);const agents=await queryAll<Record<string,unknown>>(`SELECT id,device_id,device_name,os,agent_version,protocol_version,browser_login_status,browser_type,browser_version,browser_engine,browser_runtime,browser_session_mode,browser_compatibility,status,last_heartbeat_at,last_success_sync_at,last_attempt_sync_at,account_id,CASE WHEN last_heartbeat_at IS NOT NULL AND datetime(last_heartbeat_at) >= ? THEN 1 ELSE 0 END AS online FROM creator_agents WHERE platform='douyin' ORDER BY COALESCE(last_heartbeat_at,last_active_at) DESC`,[heartbeatCutoff]);return sendSuccess(res,{agents:agents.map(agent=>({...agent,device_id:String(agent.device_id||'').slice(0,8)})),protocol_version:1});}catch(error){return creatorError(res,error,'Agent 状态加载失败');}});
router.get('/douyin/dashboard',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorNotFound(res,'未找到已同步抖音账号');const data=await getDouyinDashboard(scope.id);if(!data)return creatorNotFound(res,'该账号尚未完成标准化同步');const suggestions=data.topic_suggestions?{...data.topic_suggestions,items:await attachCreatorTopicSuggestionFeedback(scope.id,req.user!.id,data.topic_suggestions.items)}:undefined;return sendSuccess(res,{...data,topic_suggestions:suggestions,access_level:scope.access_level});}catch(error){return creatorError(res,error,'抖音驾驶舱加载失败');}});
router.post('/douyin/suggestions/:suggestionId/feedback',authenticate,requirePermission('creator:data:view'),async(req,res)=>{
  try{
    const suggestionId=String(req.params.suggestionId||'');
    const evidenceId=String(req.body?.evidence_id||'');
    const outcome=req.body?.outcome;
    const accountUid=requestedPlatformUid(req.body?.account_id);
    if(!/^[a-f0-9]{20}$/.test(suggestionId)||!/^[a-f0-9]{32}$/.test(evidenceId))return creatorBadRequest(res,'创作建议标识无效');
    if(outcome!=='adopted'&&outcome!=='not_adopted')return creatorBadRequest(res,'反馈选项无效');
    if(outcome==='adopted'&&!await userHasPermission(req.user!.id,'topic:create'))return creatorForbidden(res,'需有提报选题权限才能记录已采纳');
    if(!accountUid)return creatorBadRequest(res,'缺少创作者账号范围');
    const scope=await resolveCreatorViewScope(req.user!.role,accountUid);
    if(!scope)return creatorNotFound(res,'未找到可查看的抖音账号');
    const dashboard=await getDouyinDashboard(scope.id);
    const item=dashboard?.topic_suggestions?.items.find(candidate=>candidate.id===suggestionId&&candidate.evidence_id===evidenceId);
    if(!item)return creatorConflict(res,'该建议的样本已更新，请刷新后重新反馈');
    const feedback=await saveCreatorTopicSuggestionFeedback({creatorAccountId:scope.id,userId:req.user!.id,item,outcome});
    return sendSuccess(res,{feedback});
  }catch(error){return creatorError(res,error,'创作建议反馈保存失败');}
});
router.get('/douyin/works',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorNotFound(res,'未找到已同步抖音账号');return sendSuccess(res,await getDouyinWorks(scope.id,String(req.query.sort||'latest'),Number(req.query.limit)||20,requestedPlatformUid(req.query.cursor)));}catch(error){return creatorError(res,error,'抖音作品库加载失败');}});
router.get('/douyin/works/:id/review',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorNotFound(res,'未找到已同步抖音账号');const data=await getDouyinWorkReview(scope.id,Number(req.params.id));if(!data)return creatorNotFound(res,'作品不存在或不在查看范围内');return sendSuccess(res,data);}catch(error){return creatorError(res,error,'作品复盘加载失败');}});
router.get('/douyin/works/:id',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorNotFound(res,'未找到已同步抖音账号');const data=await getDouyinWorkDetail(scope.id,Number(req.params.id));if(!data)return creatorNotFound(res,'作品不存在或不在查看范围内');return sendSuccess(res,data);}catch(error){return creatorError(res,error,'作品复盘加载失败');}});
router.get('/douyin/works/:id/cover',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorNotFound(res,'未找到已同步抖音账号');const cover=await getDouyinManagedCover(scope.id,Number(req.params.id));if(!cover)return creatorNotFound(res,'托管封面不存在');res.set({'Content-Type':cover.mime_type,'Content-Length':String(cover.bytes.byteLength)});return res.send(Buffer.from(cover.bytes));}catch(error){return sendSafeServerError(res,'托管封面暂不可用','creator-agent:douyin-cover',error);}});
router.get('/douyin/trends',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorNotFound(res,'未找到已同步抖音账号');const period=req.query.period==='7d'||req.query.period==='90d'?req.query.period:'30d';return sendSuccess(res,await getDouyinTrends(scope.id,period));}catch(error){return creatorError(res,error,'抖音趋势加载失败');}});
router.get('/douyin/sync-logs',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorNotFound(res,'未找到已同步抖音账号');return sendSuccess(res,await getDouyinSyncLogs(scope.id));}catch(error){return creatorError(res,error,'同步日志加载失败');}});
router.post('/register',authenticate,requirePermission('creator:data:manage'),async(req,res)=>{
  try{if(!canManageCreatorData(req.user!.role))return creatorForbidden(res,'仅管理员或负责人可绑定 Creator Agent');return sendSuccess(res,await registerCreatorAgent(req.user!.id,String(req.body?.platform||''),String(req.body?.account_id||''),String(req.body?.device_id||'')),undefined,201);}
  catch(error){creatorError(res,error,'注册失败');}
});
router.post('/binding-codes',noStoreBindingCodeResponse,authenticate,requirePermission('creator:data:manage'),async(req,res)=>{
  try{
    if(!canManageCreatorData(req.user!.role))return creatorForbidden(res,'仅管理员或负责人可创建设备绑定码');
    const requestedAccountId=requestedPlatformUid(req.body?.account_id);
    if(!requestedAccountId)return creatorBadRequest(res,'account_id 必填');
    const hasRequestId=Object.prototype.hasOwnProperty.call(req.body||{},'request_id');
    if(hasRequestId&&(typeof req.body.request_id!=='string'||!req.body.request_id.trim()))return creatorBadRequest(res,'绑定码请求编号无效');
    const scope=await resolveCreatorManageScope(req.user!.role,requestedAccountId);
    if(!scope)return creatorNotFound(res,'未找到可管理的抖音账号');
    const result=await createCreatorAgentBindingCode(req.user!.id,scope.platform_uid,Number(req.body?.ttl_minutes)||10,hasRequestId?req.body.request_id:undefined);
    return sendSuccess(res,result,undefined,201);
  }catch(error){return creatorBindingRecoveryError(res,error,'绑定码创建失败');}
});
router.get('/binding-codes/requests/:requestId',noStoreBindingCodeResponse,authenticate,requirePermission('creator:data:manage'),async(req,res)=>{
  try{
    if(!canManageCreatorData(req.user!.role))return creatorForbidden(res,'仅管理员或负责人可恢复设备绑定码');
    const requestedAccountId=requestedPlatformUid(req.query.account_id);
    if(!requestedAccountId)return creatorBadRequest(res,'account_id 必填');
    const scope=await resolveCreatorManageScope(req.user!.role,requestedAccountId);
    if(!scope)return creatorNotFound(res,'未找到可管理的抖音账号');
    return sendSuccess(res,await getCreatorAgentBindingCodeRecovery(req.user!.id,scope.platform_uid,String(req.params.requestId||'')));
  }catch(error){return creatorBindingRecoveryError(res,error,'绑定码状态核实失败');}
});
router.post('/bind',noStoreBindingCodeResponse,async(req,res)=>{
  try{
    const hasRequestId=Object.prototype.hasOwnProperty.call(req.body||{},'request_id');
    const hasRecoverySecret=Object.prototype.hasOwnProperty.call(req.body||{},'recovery_secret');
    if(hasRequestId!==hasRecoverySecret)return creatorBadRequest(res,'绑定恢复凭据不完整');
    const recovery=hasRequestId?{request_id:req.body.request_id,recovery_secret:req.body.recovery_secret}:undefined;
    return res.status(201).json(await bindCreatorAgent(String(req.body?.binding_code||''),req.body?.device||{},recovery));
  }catch(error){return creatorError(res,error,'设备绑定失败');}
});
router.post('/bind/ack',noStoreBindingCodeResponse,async(req,res)=>{
  try{await acknowledgeCreatorAgentBindResult(req.body?.request_id,req.body?.recovery_secret);return res.status(204).end();}
  catch(error){return creatorError(res,error,'绑定结果确认失败');}
});
router.post('/report',(_req,res)=>sendCompatibleApiError(res,'Creator Agent /report 已停止使用，请升级客户端并使用 /data-sync',410,'ENDPOINT_DEPRECATED'));
router.post('/heartbeat',async(req,res)=>{try{res.json(await heartbeatCreatorAgent(req.body||{},req.header('authorization')));}catch(error){creatorError(res,error,'心跳失败');}});
router.post('/data-sync',async(req,res)=>{
  try{
    if(readSystemRuntimeConfig().environment==='production'&&!req.secure)return sendCompatibleApiError(res,'Creator Agent 仅允许通过 HTTPS 上传',426,'VALIDATION_ERROR');
    res.status(201).json(await acceptCreatorDataSync(req.body||{},req.header('authorization')));
  }catch(error){creatorError(res,error,'统一数据同步失败');}
});
router.get('/data',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return sendSuccess(res,{account:null,works:[],dashboard:null,fans:null,history:[],trends:[],insights:{},analytics:{},data_sources:['local_creator_center']});const [data,insights,analytics]=await Promise.all([(async()=>(await getUnifiedCreatorCenterData(scope.user_id,scope.platform_uid))??(await getCreatorCenterData(scope.user_id,scope.platform_uid)))(),getCreatorInsights(scope.id),creatorAnalyticsService.overview(scope.id)]);return sendSuccess(res,{...data,access_level:scope.access_level,insights,analytics});}catch(error){return creatorError(res,error,'查询失败');}});
router.post('/insights/refresh',authenticate,requirePermission('creator:data:manage'),async(req,res)=>{try{const scope=await resolveCreatorManageScope(req.user!.role,requestedPlatformUid(req.body?.account_id));if(!scope)return creatorForbidden(res,'仅管理员或负责人可管理账号');return sendSuccess(res,await creatorInsightService.generate(scope.id));}catch(error){return creatorError(res,error,'分析失败');}});
router.post('/accounts/:id/access',authenticate,requirePermission('creator:data:manage'),async(req,res)=>{try{const accountId=Number(req.params.id),userId=Number(req.body?.user_id),accessLevel=req.body?.access_level==='manage'?'manage':'view';if(!await canManageCreatorAccount(req.user!.id,req.user!.role,accountId))return creatorForbidden(res,'不在账号管理范围内');return sendSuccess(res,await grantCreatorAccountAccess(accountId,userId,accessLevel));}catch(error){return creatorError(res,error,'授权失败',400);}});

router.get('/works/:id/analysis',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return sendCompatibleApiError(res,'未找到已同步账号',404,'RESOURCE_NOT_FOUND');const period=req.query.period==='24h'||req.query.period==='30d'?req.query.period:'7d';const analysis=await creatorAnalyticsService.work(scope.id,Number(req.params.id),period);if(!analysis)return sendCompatibleApiError(res,'作品不存在或不在查看范围内',404,'RESOURCE_NOT_FOUND');return sendSuccess(res,analysis);}catch(error){return creatorError(res,error,'作品分析失败');}});
router.get('/trends',noStoreResponse,authenticate,requirePermission('creator:data:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return sendCompatibleApiError(res,'未找到已同步账号',404,'RESOURCE_NOT_FOUND');const period=req.query.period==='7d'||req.query.period==='90d'?req.query.period:'30d';return sendSuccess(res,await creatorAnalyticsService.trends(scope.id,period));}catch(error){return creatorError(res,error,'趋势计算失败');}});
router.get('/reports',noStoreResponse,authenticate,requirePermission('creator:report:view'),async(req,res)=>{try{const scope=await resolveCreatorViewScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return sendCompatibleApiError(res,'未找到已同步账号',404,'RESOURCE_NOT_FOUND');return sendSuccess(res,await creatorAnalyticsService.reports(scope.id));}catch(error){return creatorError(res,error,'报告查询失败');}});
router.post('/reports/generate',authenticate,requirePermission('creator:report:manage'),async(req,res)=>{try{const scope=await resolveCreatorManageScope(req.user!.role,requestedPlatformUid(req.body?.account_id));if(!scope)return sendCompatibleApiError(res,'仅管理员或负责人可管理账号',403,'PERMISSION_DENIED');const type:ReportType=req.body?.type==='daily'||req.body?.type==='monthly'?req.body.type:'weekly';return sendSuccess(res,await creatorAnalyticsService.generateReport(scope.id,type),undefined,201);}catch(error){return creatorError(res,error,'报告生成失败');}});
router.delete('/reports/:id',authenticate,requirePermission('creator:report:manage'),async(req,res)=>{try{const scope=await resolveCreatorManageScope(req.user!.role,requestedPlatformUid(req.query.account_id));if(!scope)return creatorForbidden(res,'仅管理员或负责人可管理账号');await creatorAnalyticsService.deleteReport(scope.id,Number(req.params.id));res.status(204).end();}catch(error){creatorError(res,error,'报告删除失败');}});
export default router;
