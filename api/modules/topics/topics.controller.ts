import type { Request, Response } from 'express';
import { ZodError, type ZodType } from 'zod';
import {
  auditTopicInputSchema,
  createTopicInputSchema,
  repairStageRecordInputSchema,
  topicQuerySchema,
  transitionTopicInputSchema,
  updateTopicInputSchema,
} from '@shared/schema/topics.schema';
import { idSchema } from '@shared/schema/common.schema';
import {
  sendError,
  sendNotFound,
  sendServerError,
  sendSuccess,
  sendSuccessWithPagination,
  sendV1Error,
  sendV1Success,
} from '../../utils/response';
import { TopicService } from './topics.service';
import { TopicServiceError, type TopicActor } from './topics.types';

type TopicAction = 'get' | 'create' | 'update' | 'delete' | 'audit' | 'transition' | 'repair';
const TOPIC_CREATE_REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SERVER_ERROR_MESSAGES: Record<TopicAction, string> = {
  get: '获取选题详情失败',
  create: '创建选题失败',
  update: '更新选题失败',
  delete: '删除选题失败',
  audit: '审核选题失败',
  transition: '更新状态失败',
  repair: '补齐阶段记录失败',
};

function actor(req: Request): TopicActor {
  return { id: req.user!.id, role: req.user!.role };
}

function normalizeTopicCreateRequestId(value: unknown) {
  const requestId = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!TOPIC_CREATE_REQUEST_ID_PATTERN.test(requestId)) {
    throw new TopicServiceError('TOPIC_INVALID_INPUT', '选题请求编号无效');
  }
  return requestId;
}

function createRequestIdFromBody(req: Request) {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body as Record<string, unknown>
    : null;
  const rawRequestId = body?.client_request_id;
  if (rawRequestId === undefined || rawRequestId === null) return undefined;
  return normalizeTopicCreateRequestId(rawRequestId);
}

function topicCreatePayloadBody(req: Request) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return req.body;
  const payload = { ...(req.body as Record<string, unknown>) };
  delete payload.client_request_id;
  return payload;
}

function legacyError(res: Response, error: unknown, action: TopicAction) {
  if (error instanceof ZodError) return sendError(res, '请求参数不合法', 400);
  if (error instanceof TopicServiceError) {
    if (error.code === 'TOPIC_NOT_FOUND') return sendNotFound(res, error.message);
    if (error.code === 'TOPIC_FORBIDDEN') return sendError(res, error.message, 403);
    if (error.code === 'TOPIC_DRAMA_REFERENCED') return sendError(res, error.message, 409);
    if (error.code === 'TOPIC_SUGGESTION_STALE' || error.code === 'TOPIC_STAGE_CONFLICT' || error.code === 'TOPIC_STAGE_NOT_REPAIRABLE') {
      return sendError(res, error.message, 409);
    }
    if (error.code === 'TOPIC_CREATE_REQUEST_CONFLICT') return sendError(res, error.message, 409);
    if (error.code === 'TOPIC_VERSION_CONFLICT') return sendError(res, error.message, 409);
    return sendError(res, error.message);
  }
  return sendServerError(res, SERVER_ERROR_MESSAGES[action]);
}

function v1Error(req: Request, res: Response, error: unknown) {
  if (error instanceof ZodError) {
    return sendV1Error(req, res, {
      code: 'VALIDATION_ERROR',
      message: '请求参数不合法',
      details: error.flatten(),
    }, 400);
  }
  if (error instanceof TopicServiceError) {
    if (error.code === 'TOPIC_NOT_FOUND') {
      return sendV1Error(req, res, {
        code: 'RESOURCE_NOT_FOUND',
        message: error.message,
        details: { domainCode: error.code },
      }, 404);
    }
    if (error.code === 'TOPIC_FORBIDDEN') {
      return sendV1Error(req, res, {
        code: 'PERMISSION_DENIED',
        message: error.message,
        details: { domainCode: error.code },
      }, 403);
    }
    if (error.code === 'TOPIC_INVALID_TRANSITION') {
      return sendV1Error(req, res, {
        code: 'INVALID_STATUS',
        message: error.message,
        details: { domainCode: error.code },
      }, 409);
    }
    if (error.code === 'TOPIC_DRAMA_REFERENCED') {
      return sendV1Error(req, res, {
        code: 'CONFLICT',
        message: error.message,
        details: { domainCode: error.code },
      }, 409);
    }
    if (error.code === 'TOPIC_VERSION_CONFLICT') {
      return sendV1Error(req, res, {
        code: 'CONFLICT',
        message: error.message,
        details: { domainCode: error.code },
      }, 409);
    }
    if (error.code === 'TOPIC_CREATE_REQUEST_CONFLICT') {
      return sendV1Error(req, res, {
        code: 'CONFLICT',
        message: error.message,
        details: { domainCode: error.code },
      }, 409);
    }
    if (error.code === 'TOPIC_SUGGESTION_STALE' || error.code === 'TOPIC_STAGE_CONFLICT' || error.code === 'TOPIC_STAGE_NOT_REPAIRABLE') {
      return sendV1Error(req, res, {
        code: 'CONFLICT',
        message: error.message,
        details: { domainCode: error.code },
      }, 409);
    }
    return sendV1Error(req, res, {
      code: 'VALIDATION_ERROR',
      message: error.message,
      details: { domainCode: error.code },
    }, 400);
  }
  return sendV1Error(req, res, { code: 'INTERNAL_ERROR', message: '服务器内部错误' }, 500);
}

function parse<T>(schema: ZodType<T>, value: unknown): T {
  return schema.parse(value);
}

export class TopicController {
  constructor(private readonly service: TopicService) {}

  legacyList = async (req: Request, res: Response) => {
    try {
      const query = parse(topicQuerySchema, req.query);
      const result = await this.service.listTopics(actor(req), {
        ...query,
        page: query.page ?? 1,
        limit: query.limit ?? 10,
      });
      return sendSuccessWithPagination(res, result.topics, result.total, result.page, result.limit);
    } catch (error) {
      return legacyError(res, error, 'get');
    }
  };

  legacyGet = async (req: Request, res: Response) => {
    try {
      return sendSuccess(res, await this.service.getTopic(actor(req), parse(idSchema, req.params.id)));
    } catch (error) {
      return legacyError(res, error, 'get');
    }
  };

  legacyOutlineVersions = async (req: Request, res: Response) => {
    try { return sendSuccess(res, await this.service.getOutlineVersions(actor(req), parse(idSchema, req.params.id))); }
    catch (error) { return legacyError(res, error, 'get'); }
  };

  legacyTopicCreateRequestStatus = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const requestId = normalizeTopicCreateRequestId(req.params.requestId);
      const status = await this.service.getTopicCreateRequestStatus(actor(req), requestId);
      return sendSuccess(res, status, undefined, 200, { ...status });
    } catch (error) {
      return legacyError(res, error, 'get');
    }
  };

  legacyCreate = async (req: Request, res: Response) => {
    try {
      const clientRequestId = createRequestIdFromBody(req);
      const input = parse(createTopicInputSchema, topicCreatePayloadBody(req));
      const result = await this.service.createTopic(actor(req), {
        ...input,
        description: input.description ?? '',
        platform: input.platform ?? '',
        deadline: input.deadline ?? '',
        outlineJson: typeof input.outlineJson === 'object' && input.outlineJson !== null ? JSON.stringify(input.outlineJson) : input.outlineJson,
      }, clientRequestId);
      return sendSuccess(res, result, '选题提交成功');
    } catch (error) {
      return legacyError(res, error, 'create');
    }
  };

  legacyUpdate = async (req: Request, res: Response) => {
    try {
      const input = parse(updateTopicInputSchema, req.body);
      await this.service.updateTopic(actor(req), parse(idSchema, req.params.id), {
        ...input,
        outlineJson: typeof input.outlineJson === 'object' && input.outlineJson !== null ? JSON.stringify(input.outlineJson) : input.outlineJson,
      });
      return sendSuccess(res, null, '选题更新成功');
    } catch (error) {
      return legacyError(res, error, 'update');
    }
  };

  legacyDelete = async (req: Request, res: Response) => {
    try {
      await this.service.deleteTopic(actor(req), parse(idSchema, req.params.id));
      return sendSuccess(res, null, '选题删除成功');
    } catch (error) {
      return legacyError(res, error, 'delete');
    }
  };

  legacyAudit = async (req: Request, res: Response) => {
    try {
      const input = parse(auditTopicInputSchema, req.body);
      await this.service.auditTopic(actor(req), parse(idSchema, req.params.id), { ...input, comment: input.comment ?? '' });
      const statusText = input.status === 'approved' ? '审核通过' : '审核驳回';
      return sendSuccess(res, null, `选题${statusText}`);
    } catch (error) {
      return legacyError(res, error, 'audit');
    }
  };

  legacyTransition = async (req: Request, res: Response) => {
    try {
      await this.service.transitionTopic(actor(req), parse(idSchema, req.params.id), parse(transitionTopicInputSchema, req.body));
      return sendSuccess(res, null, '状态更新成功');
    } catch (error) {
      return legacyError(res, error, 'transition');
    }
  };

  legacyRepairCurrentStageRecord = async (req: Request, res: Response) => {
    try {
      const input = parse(repairStageRecordInputSchema, req.body ?? {});
      const result = await this.service.repairCurrentStageRecord(actor(req), parse(idSchema, req.params.id), input.expected_status);
      return sendSuccess(res, result, result.created ? '阶段记录已补齐' : '阶段记录已存在');
    } catch (error) {
      return legacyError(res, error, 'repair');
    }
  };

  v1List = async (req: Request, res: Response) => {
    try {
      const query = parse(topicQuerySchema, req.query);
      const result = await this.service.listTopics(actor(req), {
        ...query,
        page: query.page ?? 1,
        limit: query.limit ?? 10,
      });
      return sendV1Success(req, res, result.topics, {
        page: result.page,
        limit: result.limit,
        total: result.total,
      });
    } catch (error) { return v1Error(req, res, error); }
  };

  v1Get = async (req: Request, res: Response) => {
    try { return sendV1Success(req, res, await this.service.getTopic(actor(req), parse(idSchema, req.params.id))); }
    catch (error) { return v1Error(req, res, error); }
  };

  v1OutlineVersions = async (req: Request, res: Response) => {
    try { return sendV1Success(req, res, await this.service.getOutlineVersions(actor(req), parse(idSchema, req.params.id))); }
    catch (error) { return v1Error(req, res, error); }
  };

  v1TopicCreateRequestStatus = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const requestId = normalizeTopicCreateRequestId(req.params.requestId);
      return sendV1Success(req, res, await this.service.getTopicCreateRequestStatus(actor(req), requestId));
    } catch (error) { return v1Error(req, res, error); }
  };

  v1Create = async (req: Request, res: Response) => {
    try {
      const clientRequestId = createRequestIdFromBody(req);
      const input = parse(createTopicInputSchema, topicCreatePayloadBody(req));
      const normalized = {
        ...input,
        description: input.description ?? '',
        platform: input.platform ?? '',
        deadline: input.deadline ?? '',
        outlineJson: typeof input.outlineJson === 'object' && input.outlineJson !== null
          ? JSON.stringify(input.outlineJson)
          : input.outlineJson,
      };
      return sendV1Success(req, res, await this.service.createTopic(actor(req), normalized, clientRequestId));
    } catch (error) { return v1Error(req, res, error); }
  };

  v1Update = async (req: Request, res: Response) => {
    try {
      const input = parse(updateTopicInputSchema, req.body);
      const id = parse(idSchema, req.params.id);
      const normalized = {
        ...input,
        outlineJson: typeof input.outlineJson === 'object' && input.outlineJson !== null
          ? JSON.stringify(input.outlineJson)
          : input.outlineJson,
      };
      await this.service.updateTopic(actor(req), id, normalized);
      return sendV1Success(req, res, null);
    } catch (error) { return v1Error(req, res, error); }
  };

  v1Delete = async (req: Request, res: Response) => {
    try {
      await this.service.deleteTopic(actor(req), parse(idSchema, req.params.id));
      return sendV1Success(req, res, null);
    } catch (error) { return v1Error(req, res, error); }
  };

  v1Audit = async (req: Request, res: Response) => {
    try {
      const input = parse(auditTopicInputSchema, req.body);
      await this.service.auditTopic(actor(req), parse(idSchema, req.params.id), { ...input, comment: input.comment ?? '' });
      return sendV1Success(req, res, null);
    } catch (error) { return v1Error(req, res, error); }
  };

  v1Transition = async (req: Request, res: Response) => {
    try {
      await this.service.transitionTopic(
        actor(req),
        parse(idSchema, req.params.id),
        parse(transitionTopicInputSchema, req.body),
      );
      return sendV1Success(req, res, null);
    } catch (error) { return v1Error(req, res, error); }
  };

  v1RepairCurrentStageRecord = async (req: Request, res: Response) => {
    try {
      const input = parse(repairStageRecordInputSchema, req.body ?? {});
      const result = await this.service.repairCurrentStageRecord(actor(req), parse(idSchema, req.params.id), input.expected_status);
      return sendV1Success(req, res, result);
    } catch (error) { return v1Error(req, res, error); }
  };
}
