import { Request, Response, NextFunction } from 'express';
import { queryOne } from '../database/utils';
import { verifyToken } from '../utils/jwt';
import { verifyAccessTokenV1 } from '../modules/auth/token.service';
import { SessionService } from '../modules/auth/session/session.service';
import { SqliteSessionRepository } from '../modules/auth/session/session.sqlite-repository';
import { User } from '../types';
import { sendCompatibleApiError, sendV1Error } from '../utils/response';

const sessionService = new SessionService({ repository: new SqliteSessionRepository() });

/* eslint-disable @typescript-eslint/no-namespace */
declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export function extractBearerToken(authorizationHeader?: string) {
  if (!authorizationHeader) {
    return null;
  }

  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req.headers.authorization);
  
  if (!token) {
    if (req.originalUrl.startsWith('/api/v1/')) {
      return sendV1Error(req, res, { code: 'AUTH_REQUIRED', message: '未登录' }, 401);
    }
    return sendCompatibleApiError(res, '未登录', 401, 'AUTH_REQUIRED');
  }
  
  try {
    const legacyPayload = verifyToken(token);
    let userId = Number(legacyPayload?.userId);
    const isLegacyToken = Number.isSafeInteger(userId) && userId > 0;
    let legacyAuthVersion = Number(legacyPayload?.authVersion);

    // The legacy verifier deliberately does not constrain issuer/audience, so it can
    // decode a V1 token without producing a legacy userId. Recognise V1 explicitly
    // and check its server-side session before allowing it onto legacy business APIs.
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      const accessPayload = verifyAccessTokenV1(token);
      if (accessPayload) {
        const sessionResult = await sessionService.getSession(accessPayload.sid);
        const sessionUserId = Number(accessPayload.sub);
        if (
          sessionResult.state === 'ACTIVE' &&
          sessionResult.session?.userId === sessionUserId &&
          Number.isSafeInteger(sessionUserId) &&
          sessionUserId > 0
        ) {
          userId = sessionUserId;
          legacyAuthVersion = Number.NaN;
        }
      }
    }

    if (!Number.isSafeInteger(userId) || userId <= 0) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'AUTH_REQUIRED', message: '登录已过期，请重新登录' }, 401);
      }
      return sendCompatibleApiError(res, '登录已过期，请重新登录', 401, 'AUTH_SESSION_EXPIRED');
    }
    
    const result = await queryOne(`SELECT * FROM users WHERE id = ?`, [userId]);
    
    if (!result) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'AUTH_REQUIRED', message: '用户不存在' }, 401);
      }
      return sendCompatibleApiError(res, '用户不存在', 401, 'AUTH_REQUIRED');
    }
    
    const resultRecord = result as Record<string, unknown>;
    if (isLegacyToken && legacyAuthVersion !== Number(resultRecord.auth_version ?? 1)) {
      return sendCompatibleApiError(res, '登录已失效，请重新登录', 401, 'AUTH_SESSION_EXPIRED');
    }
    const user: User = {
      id: Number(resultRecord.id),
      username: String(resultRecord.username),
      email: String(resultRecord.email ?? ''),
      role: String(resultRecord.role) as User['role'],
      name: String(resultRecord.name ?? ''),
      enabled: Number(resultRecord.enabled) === 1,
      force_change_password: Number(resultRecord.force_change_password ?? 0) === 1,
      created_at: String(resultRecord.created_at),
      updated_at: String(resultRecord.updated_at)
    };
    
    if (!user.enabled) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'AUTH_REQUIRED', message: '账号已被禁用' }, 401);
      }
      return sendCompatibleApiError(res, '账号已被禁用', 401, 'AUTH_REQUIRED');
    }
    
    req.user = user;
    // A password reset is a server-side gate, including direct API callers.
    // The legacy change-password flow must remain reachable to clear the flag.
    if (user.force_change_password && ![
      '/api/auth/change-password', '/api/auth/logout', '/api/auth/me',
    ].includes(req.path === '/' ? req.baseUrl : `${req.baseUrl}${req.path}`)) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'PASSWORD_CHANGE_REQUIRED', message: '请先修改密码' }, 403);
      }
      return sendCompatibleApiError(res, '请先修改密码', 403, 'PASSWORD_CHANGE_REQUIRED');
    }
    next();
  } catch (error) {
    return next(error);
  }
}

export function requireRole(roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'AUTH_REQUIRED', message: '未登录' }, 401);
      }
      return sendCompatibleApiError(res, '未登录', 401, 'AUTH_REQUIRED');
    }
    
    if (!roles.includes(req.user.role)) {
      if (req.originalUrl.startsWith('/api/v1/')) {
        return sendV1Error(req, res, { code: 'PERMISSION_DENIED', message: '权限不足' }, 403);
      }
      return sendCompatibleApiError(res, '权限不足', 403, 'PERMISSION_DENIED');
    }
    
    next();
  };
}
