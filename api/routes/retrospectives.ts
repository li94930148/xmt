import express, { type Request, type Response } from 'express';
import { createAsyncRouter } from '../middleware/async-router';
import { authenticate } from '../middleware/auth.js';
import { noStoreResponse } from '../middleware/no-store.js';
import { sendSuccess } from '../utils/response.js';
import {
  RetrospectiveServiceError,
  archiveRetrospective,
  createRetroAction,
  createRetroTemplate,
  createRetrospective,
  exportRetrospective,
  generateRetrospectiveSnapshot,
  getRetroActionCreateRequestStatus,
  getRetroActionUpdateRequestStatus,
  getRetrospectiveCreateRequestStatus,
  getRetrospectiveUpdateRequestStatus,
  getRetrospectiveDetail,
  listMyRetroActions,
  listRetrospectiveDailyRisks,
  listRetroTemplates,
  listRetrospectives,
  publishRetrospective,
  updateRetroAction,
  updateRetrospective,
} from '../services/retrospectives.js';
import type {
  CreateRetroActionInput,
  CreateRetroTemplateInput,
  CreateRetrospectiveInput,
  GenerateSnapshotInput,
  RetrospectiveListFilters,
  UpdateRetroActionInput,
  UpdateRetrospectiveInput,
} from '../types/retrospectives.js';
import { apiLogger } from '../observability/logger.js';

const router = createAsyncRouter();

router.use(noStoreResponse);
router.use('/create-requests/:requestId', noStoreResponse);
router.use('/:id/actions/create-requests/:requestId', noStoreResponse);
router.use('/actions/:actionId/update-requests/:requestId', noStoreResponse);
router.use('/:id/update-requests/:requestId', noStoreResponse);
router.get('/:id', noStoreResponse);
router.use(authenticate);

function getQueryString(req: Request, key: string) {
  const value = req.query[key];
  return typeof value === 'string' ? value : undefined;
}

function getQueryNumber(req: Request, key: string) {
  const value = getQueryString(req, key);
  if (!value) {
    return undefined;
  }
  const num = Number(value);
  return Number.isInteger(num) ? num : undefined;
}

function parseId(value: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new RetrospectiveServiceError(400, 'INVALID_ID', 'ID is invalid');
  }
  return id;
}

function getCreateRequestId(req: Request, label = '复盘创建') {
  const headerValue = req.get('X-Idempotency-Key');
  const bodyValue: unknown = req.body?.client_request_id;
  if (bodyValue !== undefined && bodyValue !== null && typeof bodyValue !== 'string') {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', `${label}请求编号无效`);
  }
  if (headerValue && typeof bodyValue === 'string' && bodyValue.trim()
    && headerValue.trim().toLowerCase() !== bodyValue.trim().toLowerCase()) {
    throw new RetrospectiveServiceError(400, 'INVALID_REQUEST_ID', `请求头与请求内容中的${label}编号不一致`);
  }
  return headerValue || (typeof bodyValue === 'string' ? bodyValue : undefined);
}

function sendData(res: Response, data: unknown) {
  return sendSuccess(res, data);
}

function handleError(error: unknown, res: Response) {
  if (error instanceof RetrospectiveServiceError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }

  apiLogger.error({
    module: 'retrospectives',
    operation: 'request.failed',
    error: { code: 'INTERNAL_ERROR', name: error instanceof Error ? error.name : 'UnknownError' },
  }, 'api.retrospectives.request_failed');
  return res.status(500).json({
    success: false,
    code: 'INTERNAL_ERROR',
    message: 'Retrospective service error',
  });
}

router.get('/templates', async (req, res) => {
  try {
    const includeDisabled = getQueryString(req, 'includeDisabled') === '1';
    sendData(res, await listRetroTemplates(req.user, includeDisabled));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/create-requests/:requestId', async (req, res) => {
  try {
    sendData(res, await getRetrospectiveCreateRequestStatus(req.user, req.params.requestId));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/:id/actions/create-requests/:requestId', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    sendData(res, await getRetroActionCreateRequestStatus(
      req.user,
      parseId(req.params.id),
      req.params.requestId,
    ));
  } catch (error) {
    handleError(error, res);
  }
});

router.post('/templates', async (req, res) => {
  try {
    sendData(res, await createRetroTemplate(req.user, req.body as CreateRetroTemplateInput));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/', async (req, res) => {
  try {
    const filters: RetrospectiveListFilters = {
      status: getQueryString(req, 'status') as RetrospectiveListFilters['status'],
      category: getQueryString(req, 'category') as RetrospectiveListFilters['category'],
      start: getQueryString(req, 'start'),
      end: getQueryString(req, 'end'),
      ownerId: getQueryNumber(req, 'ownerId'),
      keyword: getQueryString(req, 'keyword'),
      limit: getQueryNumber(req, 'limit'),
    };
    sendData(res, await listRetrospectives(req.user, filters));
  } catch (error) {
    handleError(error, res);
  }
});

router.post('/', async (req, res) => {
  try {
    sendData(res, await createRetrospective(
      req.user,
      req.body as CreateRetrospectiveInput,
      getCreateRequestId(req),
    ));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/actions/mine', async (req, res) => {
  try {
    sendData(res, await listMyRetroActions(req.user, getQueryString(req, 'status')));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/actions/:actionId/update-requests/:requestId', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    sendData(res, await getRetroActionUpdateRequestStatus(
      req.user,
      parseId(req.params.actionId),
      req.params.requestId,
    ));
  } catch (error) {
    handleError(error, res);
  }
});

router.patch('/actions/:actionId', async (req, res) => {
  try {
    sendData(res, await updateRetroAction(
      req.user,
      parseId(req.params.actionId),
      req.body as UpdateRetroActionInput,
      req.get('X-Idempotency-Key'),
    ));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/:id/daily-risks', async (req, res) => {
  try {
    sendData(res, await listRetrospectiveDailyRisks(req.user, parseId(req.params.id)));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/:id/export', async (req, res) => {
  try {
    sendData(res, await exportRetrospective(req.user, parseId(req.params.id), getQueryString(req, 'type')));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/:id', async (req, res) => {
  try {
    sendData(res, await getRetrospectiveDetail(req.user, parseId(req.params.id)));
  } catch (error) {
    handleError(error, res);
  }
});

router.get('/:id/update-requests/:requestId', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    sendData(res, await getRetrospectiveUpdateRequestStatus(
      req.user,
      parseId(req.params.id),
      req.params.requestId,
    ));
  } catch (error) {
    handleError(error, res);
  }
});

router.put('/:id', async (req, res) => {
  try {
    sendData(res, await updateRetrospective(
      req.user,
      parseId(req.params.id),
      req.body as UpdateRetrospectiveInput,
      req.get('X-Idempotency-Key'),
    ));
  } catch (error) {
    handleError(error, res);
  }
});

router.post('/:id/snapshot', async (req, res) => {
  try {
    sendData(res, await generateRetrospectiveSnapshot(req.user, parseId(req.params.id), req.body as GenerateSnapshotInput));
  } catch (error) {
    handleError(error, res);
  }
});

router.post('/:id/publish', async (req, res) => {
  try {
    sendData(res, await publishRetrospective(req.user, parseId(req.params.id)));
  } catch (error) {
    handleError(error, res);
  }
});

router.post('/:id/archive', async (req, res) => {
  try {
    sendData(res, await archiveRetrospective(req.user, parseId(req.params.id)));
  } catch (error) {
    handleError(error, res);
  }
});

router.post('/:id/actions', async (req, res) => {
  try {
    const requestId = getCreateRequestId(req, '行动项创建');
    sendData(res, await createRetroAction(req.user, parseId(req.params.id), {
      ...(req.body as CreateRetroActionInput),
      client_request_id: requestId,
    }));
  } catch (error) {
    handleError(error, res);
  }
});

export default router;
