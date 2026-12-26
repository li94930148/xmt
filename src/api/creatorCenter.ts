import { useAuthStore } from '@/store';
import type { CreatorTopicSuggestionFeedback, CreatorTopicSuggestionOutcome, CreatorTopicSuggestions } from '../../shared/types/creator-topic-suggestions';
export type CreatorTrend={content_id:number;metric_name:string;metric_value:number;record_time:string};
export type CreatorHealth={score:number;content_activity:number;fan_growth_rate:number|null;interaction_rate:number;content_stability:number;basis:Record<string,string>};
export type CreatorRatedWork={id:number;title:string;score:number;level:'viral'|'excellent'|'normal'|'low';engagement_rate:number;completion_rate:number;fans_gained:number};
export type CreatorCenterData={account:(Record<string,unknown>&{account_id:string;snapshot_time:string;source:string})|null;works:Array<Record<string,unknown>>;dashboard:Record<string,unknown>|null;fans:Record<string,unknown>|null;history:Array<{snapshot_time:string;source:string;fans_count?:number;play_count?:number;interaction_count?:number;profile_visit_count?:number}>;trends?:CreatorTrend[];insights?:Record<string,Record<string,unknown>>;analytics?:{health?:CreatorHealth;levels?:Record<string,number>;rated_works?:CreatorRatedWork[]};access_level?:'view'|'manage';data_sources:string[]};
export function unwrapCreatorResponse<T>(payload:unknown):T{if(payload&&typeof payload==='object'&&!Array.isArray(payload)){const record=payload as Record<string,unknown>;if(record.success===true&&Object.prototype.hasOwnProperty.call(record,'data'))return record.data as T;}return payload as T;}
export async function getCreatorCenterData(accountId?:string):Promise<CreatorCenterData>{const token=useAuthStore.getState().token;const query=accountId?`?account_id=${encodeURIComponent(accountId)}`:'';const response=await fetch(`/api/creator-agent/data${query}`,{headers:token?{Authorization:`Bearer ${token}`}:{},cache:'no-store'});if(!response.ok)throw new Error('创作者中心数据加载失败');return unwrapCreatorResponse<CreatorCenterData>(await response.json());}

export type CreatorWorkAnalysis={score:number;level:CreatorRatedWork['level'];engagement_rate:number;completion_rate:number;fans_gained:number;average_play_duration:number;period:'24h'|'7d'|'30d';rules:Record<string,unknown>;trend:Array<{time:string;plays:number|null;interactions:number|null;fans:number|null}>;comments:{count:number;hot_words:Array<{word:string;count:number}>;keywords:Array<{word:string;count:number}>;feedback:Array<{label:string;count:number}>;samples:string[]};traffic:{recommendation:number;search:number;following:number;other:number};work:{id:number;platform_item_id:string;title:string;cover_url:string;publish_time:string;duration:number;tags:string[];url:string;metrics:{plays:number;likes:number;comments:number;shares:number;favorites:number;completion_rate:number;average_play_duration:number;fans_gained:number}}};
export type CreatorTrendSeries={period:'7d'|'30d'|'90d';days:number;series:Record<'plays'|'fans'|'interactions'|'publishes',Array<{time:string;value:number}>>};
export type CreatorReport={id:number;type:'daily'|'weekly'|'monthly';created_at:string;content:Record<string,unknown>};
const authHeaders=()=>{const headers=new Headers({'Content-Type':'application/json'});const token=useAuthStore.getState().token;if(token)headers.set('Authorization',`Bearer ${token}`);return headers;};
async function creatorJson<T>(path:string,init?:RequestInit):Promise<T>{const headers=authHeaders();new Headers(init?.headers).forEach((value,key)=>headers.set(key,value));const method=(init?.method||'GET').toUpperCase();const requestInit:RequestInit={...init,headers};if(method==='GET')requestInit.cache='no-store';const response=await fetch(`/api/creator-agent${path}`,requestInit);if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(String(body.message||'创作者分析请求失败'));}if(response.status===204)return undefined as T;return unwrapCreatorResponse<T>(await response.json());}
export const getCreatorWorkAnalysis=(id:string,period:'24h'|'7d'|'30d')=>creatorJson<CreatorWorkAnalysis>(`/works/${encodeURIComponent(id)}/analysis?period=${period}`);
export const getCreatorTrends=(period:'7d'|'30d'|'90d')=>creatorJson<CreatorTrendSeries>(`/trends?period=${period}`);
export const getCreatorReports=()=>creatorJson<CreatorReport[]>('/reports',{cache:'no-store'});
export const generateCreatorReport=(type:'daily'|'weekly'|'monthly',accountId:string)=>creatorJson<Record<string,unknown>>('/reports/generate',{method:'POST',body:JSON.stringify({type,account_id:accountId})});
export const deleteCreatorReport=(id:number,accountId:string)=>creatorJson<void>(`/reports/${id}?account_id=${encodeURIComponent(accountId)}`,{method:'DELETE'});

export type DouyinWorkPerformance={score:number;level:'viral'|'excellent'|'normal'|'low';is_viral:boolean;interaction_count:number;interaction_rate:number;share_rate:number;completion_rate:number;completion_rate_available:boolean;score_components:{play:number;interaction:number;share:number;completion:number|null};viral_reasons:string[]};
export type DouyinWork = {id:number;account_id:number;aweme_id:string;title:string;cover_url:string;cover_candidates?:string[];managed_cover_available?:boolean;publish_time:string;play_count:number;like_count:number;comment_count:number;share_count:number;collect_count:number;duration:number;completion_rate:number;interaction_rate:number;viral_tag?:string;content_category?:string;content_json?:string;performance:DouyinWorkPerformance};
export type DouyinWorksPage = {items:DouyinWork[];next_cursor:string|null;has_more:boolean;page_size:number};
export type DouyinHealth={score:number;level:'excellent'|'healthy'|'watch'|'risk';available_weight:number;dimensions:{data_freshness:{score:number;weight:number;days_since_sync:number|null};content_activity:{score:number;weight:number;works_published_30d:number};engagement_quality:{score:number;weight:number;interaction_rate:number};fan_growth:{score:number|null;weight:number;growth_rate:number|null;status:'ready'|'unavailable';reason:string|null}};data_notes:string[]};
export type DouyinDashboardData = {topic_suggestions?:CreatorTopicSuggestions;account:Record<string,unknown>;metrics:{fans_count:number|null;fans_observed_on?:string|null;works_count:number;play_count:number;interaction_count:number;interaction_rate:number;share_rate:number;viral_works_count:number};health:DouyinHealth;growth_7d:{fans:number|null;plays:number|null;interactions:number|null;collected_at?:string|null;observed_through_date?:string|null}|null;growth_30d:{fans:number|null;plays:number|null;interactions:number|null}|null;top_works:DouyinWork[];snapshot_count:number;snapshot_start_date:string|null;data_status:'ready'|'partial';data_source:string;official_snapshot_at?:string|null;last_success_at:string|null;missing_fields:string[];warnings:string[];access_level:'view'|'manage';metric_sources:Record<string,string>;formulas:Record<string,string>};
export type DouyinWorkDetailData = {work:DouyinWork;snapshots:Array<{snapshot_time:string;play_count:number;like_count:number;comment_count:number;share_count:number;collect_count:number;completion_rate:number;interaction_rate:number}>;analysis:{viral_tag:string;content_category:string;content:Record<string,unknown>;ai:Record<string,unknown>}|null;performance:DouyinWorkPerformance;baselines:Record<string,number>;formulas:Record<string,string>;metric_sources:string[];review?:{score:number;level:DouyinWorkPerformance['level'];is_viral:boolean;viral_reasons:string[];snapshot_delta:Record<string,number>|null;snapshot_count:number;evidence_only:boolean}};
export type DouyinTrendData = {period:'7d'|'30d'|'90d';snapshots:Array<{snapshot_date:string;fans_count:number|null;works_count:number;play_count:number;like_count:number;comment_count:number;share_count:number;interaction_count:number;tracked_interaction_rate:number}>;source:'douyin_daily_snapshots'|'creator_official_daily_metrics';metric_semantics:'cumulative_snapshot'|'daily_flow';data_status:'ready'|'partial';snapshot_start_date:string|null;missing_fields:string[];note:string};
export const getDouyinDashboard=(accountUid?:string,signal?:AbortSignal)=>creatorJson<DouyinDashboardData>(`/douyin/dashboard${accountUid?`?account_id=${encodeURIComponent(accountUid)}`:''}`,{signal});
export const submitCreatorTopicSuggestionFeedback=(accountUid:string,suggestionId:string,evidenceId:string,outcome:CreatorTopicSuggestionOutcome)=>creatorJson<{feedback:CreatorTopicSuggestionFeedback}>(`/douyin/suggestions/${encodeURIComponent(suggestionId)}/feedback`,{method:'POST',body:JSON.stringify({account_id:accountUid,evidence_id:evidenceId,outcome})});
export type CreatorTopicSuggestionFeedbackVerification=
  | {status:'saved';feedback:CreatorTopicSuggestionFeedback}
  | {status:'not_recorded'}
  | {status:'changed'};
export async function verifyCreatorTopicSuggestionFeedback(
  accountUid:string,
  suggestionId:string,
  evidenceId:string,
  outcome:CreatorTopicSuggestionOutcome,
):Promise<CreatorTopicSuggestionFeedbackVerification>{
  const dashboard=await getDouyinDashboard(accountUid);
  const suggestions=dashboard.topic_suggestions;
  if(suggestions?.account_uid!==accountUid)return {status:'changed'};
  const item=suggestions.items.find(value=>value.id===suggestionId&&value.evidence_id===evidenceId);
  if(!item)return {status:'changed'};
  const feedback=item.feedback??{my_outcome:null,adopted_count:0,not_adopted_count:0};
  if(feedback.my_outcome===outcome)return {status:'saved',feedback};
  if(feedback.my_outcome===null)return {status:'not_recorded'};
  return {status:'changed'};
}
export const getDouyinWorks=(sort='latest',limit=20,cursor?:string)=>creatorJson<DouyinWorksPage>(`/douyin/works?sort=${encodeURIComponent(sort)}&limit=${Math.min(100,Math.max(1,limit))}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`);
export async function getDouyinManagedCover(id:number,signal?:AbortSignal,accountUid?:string){const response=await fetch(`/api/creator-agent/douyin/works/${encodeURIComponent(id)}/cover${accountUid?`?account_id=${encodeURIComponent(accountUid)}`:''}`,{headers:authHeaders(),signal,cache:'no-store'});if(!response.ok)throw new Error('托管封面不可用');return response.blob();}
export const getDouyinWorkDetail=(id:string)=>creatorJson<DouyinWorkDetailData>(`/douyin/works/${encodeURIComponent(id)}`);
export const getDouyinWorkReview=(id:string,accountUid?:string,signal?:AbortSignal)=>creatorJson<DouyinWorkDetailData>(`/douyin/works/${encodeURIComponent(id)}/review${accountUid?`?account_id=${encodeURIComponent(accountUid)}`:''}`,{signal});
export const getDouyinTrends=(period:'7d'|'30d'|'90d')=>creatorJson<DouyinTrendData>(`/douyin/trends?period=${period}`);
export const getDouyinSyncLogs=(accountUid?:string)=>creatorJson<Array<Record<string,unknown>>>(`/douyin/sync-logs${accountUid?`?account_id=${encodeURIComponent(accountUid)}`:''}`);
