import type { Request, Response } from 'express';
import { apiErrorSchema, type ApiErrorCode } from '@shared/schema/error.schema';
import type { Pagination } from '@shared/schema/pagination.schema';
import { apiLogger } from '../observability/logger.js';

// 统一 API 响应格式
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
  code?: ApiErrorCode;
  pagination?: {
    page: number;
    limit: number;
    total: number;
  };
}

// 成功响应
export function sendSuccess<T, TAdditional extends Record<string, unknown> = Record<string, never>>(
  res: Response,
  data?: T,
  message?: string,
  statusCode = 200,
  additionalFields?: TAdditional,
) {
  const response = {
    ...additionalFields,
    success: true as const,
    ...(data === undefined ? {} : { data }),
    ...(message ? { message } : {}),
  };
  return res.status(statusCode).json(response);
}

// 带分页的成功响应
export function sendSuccessWithPagination<T, TAdditional extends Record<string, unknown> = Record<string, never>>(
  res: Response,
  data: T[],
  total: number,
  page: number,
  limit: number,
  message?: string,
  additionalFields?: TAdditional,
  paginationAdditionalFields?: Record<string, unknown>,
) {
  const response = {
    ...additionalFields,
    success: true,
    data,
    pagination: { ...paginationAdditionalFields, page, limit, total },
    ...(message ? { message } : {}),
  };
  return res.status(200).json(response);
}

// 错误响应
export function sendError<T = unknown>(res: Response, error: string, statusCode = 400, code?: ApiErrorCode, data?: T) {
  const response: ApiResponse<T> = {
    success: false,
    error,
    ...(code ? { code } : {}),
    ...(data === undefined ? {} : { data }),
  };
  return res.status(statusCode).json(response);
}

/** Standard legacy API error envelope with the old message field retained for callers that read it directly. */
export function sendCompatibleApiError<TFields extends Record<string, unknown> = Record<string, never>>(
  res: Response,
  error: string,
  statusCode: number,
  code: ApiErrorCode,
  additionalFields?: TFields,
) {
  return res.status(statusCode).json({
    ...additionalFields,
    success: false,
    error,
    message: error,
    code,
  });
}

// 未授权响应
export function sendUnauthorized(res: Response, message = '未授权') {
  return sendError(res, message, 401);
}

// 禁止访问响应
export function sendForbidden(res: Response, message = '无权限执行此操作') {
  return sendError(res, message, 403);
}

// 未找到响应
export function sendNotFound(res: Response, message = '资源不存在') {
  return sendError(res, message, 404);
}

// 服务器错误响应（不泄露内部错误信息）
export function sendServerError(res: Response, message = '服务器内部错误') {
  return sendError(res, message, 500);
}

// 新路由应使用固定安全文案和错误码；内部异常仅记录类型，避免日志二次泄露绑定参数。
export function sendSafeServerError(
  res: Response,
  message = '服务器内部错误',
  context = 'API',
  error?: unknown,
) {
  const errorName = error instanceof Error ? error.name : typeof error;
  const requestId = res.getHeader('X-Request-ID');
  apiLogger.error({
    requestId: typeof requestId === 'string' ? requestId : undefined,
    module: 'api',
    operation: context,
    error: { code: 'INTERNAL_ERROR', name: errorName },
  }, 'api.error.internal');
  return res.status(500).json({ success: false, code: 'INTERNAL_ERROR', message });
}

/**
 * Removes implementation details from legacy route failures before they leave
 * the process. Older routes still return `{ message, error }`; libsql errors
 * make `sql` and `params` enumerable, so serializing those objects leaks data.
 */
export function sanitizeServerErrorPayload(payload: unknown, requestId?: string): unknown {
  if (apiErrorSchema.safeParse(payload).success) {
    return payload;
  }
  if (!payload || typeof payload !== 'object' || !Object.prototype.hasOwnProperty.call(payload, 'error')) {
    return payload;
  }

  const { error, ...safePayload } = payload as Record<string, unknown>;
  const errorName = error instanceof Error ? error.name : typeof error;
  apiLogger.error({
    requestId,
    module: 'api',
    operation: 'response.sanitized',
    error: { code: 'INTERNAL_ERROR', name: errorName },
  }, 'api.error.internal');
  return { ...safePayload, success: false, code: 'INTERNAL_ERROR' };
}

export type V1ResponseMeta = Partial<Pagination> & Record<string, unknown>;

export function sendV1Success<T>(
  req: Request,
  res: Response,
  data: T,
  meta: V1ResponseMeta = {},
  statusCode = 200,
) {
  return res.status(statusCode).json({
    success: true,
    data,
    meta: { ...meta, requestId: req.requestId },
  });
}

export function sendV1Error(
  req: Request,
  res: Response,
  error: { code: ApiErrorCode; message: string; details?: unknown },
  statusCode: number,
) {
  return res.status(statusCode).json({
    success: false,
    error: {
      code: error.code,
      message: error.message,
      requestId: req.requestId,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
  });
}
