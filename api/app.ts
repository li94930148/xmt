/**
 * This is a API server
 */

import express, {
  type Request,
  type Response,
} from 'express'
import cors from 'cors'
import helmet from 'helmet'
import path from 'path'
import { fileURLToPath } from 'url'
import http from 'http'
import https from 'https'
import fs from 'fs'
import { Server, type Socket } from 'socket.io'
import { SocketLifecycleObserver } from './observability/socket-lifecycle-observability.js'
import { initDatabase, closeDatabase } from './database/db.js'
import { queryOne } from './database/utils.js'
import { verifyToken } from './utils/jwt.js'
import { verifyAccessTokenV1 } from './modules/auth/token.service.js'
import { ADMIN_SOCKET_ROOM, PUBLIC_SOCKET_ROOMS, setSocketIO } from './utils/socket.js'
import { apiLimiter } from './middleware/rateLimit.js'
import { HTTP_JSON_BODY_LIMIT } from './utils/limits.js'
import { isAllowedRequestOrigin } from './security/origin-policy.js'
import { requireDirectLoopback } from './security/internal-access.js'
import { resolveServerBinding } from './config/server-bind.js'
import { resolveAppRuntimeConfig } from './config/app-runtime.js'
import authRoutes from './routes/auth.js'
import topicsRoutes from './routes/topics.js'
import topicResourcesRoutes from './routes/topic-resources.js'
import productionResourcesRoutes from './routes/production-resources.js'
import { v1TopicsRouter } from './modules/topics/index.js'
import dramaRoutes from './modules/drama/drama.routes.js'
import { createAuthV1Module } from './modules/auth/v1/index.js'
import { authRolloutGovernanceRouter } from './modules/auth/rollout/auth-rollout.routes.js'
import { authMetricsPrometheusExporter } from './modules/auth/events/index.js'
import { createAuthMetricsHttpRouter, readAuthMetricsHttpConfig } from './modules/auth/metrics/index.js'
import { openApiRouter } from './openapi.js'
import { requestId } from './middleware/request-id.js'
import { requestObservability } from './middleware/request-observability.js'
import { asyncHandler } from './middleware/async-router.js'
import { requestErrorHandler } from './middleware/request-error-handler.js'
import { getProcessReadiness, markProcessUnhealthy } from './middleware/process-health.js'
import { apiLogger } from './observability/logger.js'
import { authRolloutRuntimeReadiness } from './config/auth-rollout-runtime.js'
import { sanitizeServerErrorPayload, sendV1Error } from './utils/response.js'
import usersRoutes from './routes/users.js'
import messagesRoutes from './routes/messages.js'
import analyticsRoutes from './routes/analytics.js'
import resourcesRoutes from './routes/resources.js'
import resourceCenterRoutes from './routes/resource-center.js'
import workflowRoutes from './routes/workflow.js'
import inspirationsRoutes from './routes/inspirations.js'
import templatesRoutes from './routes/templates.js'
import achievementsRoutes from './routes/achievements.js'
import announcementsRoutes from './routes/announcements.js'
import pomodoroRoutes from './routes/pomodoro.js'
import calendarRoutes from './routes/calendar.js'
import exportRoutes from './routes/export.js'
import douyinRoutes from './routes/douyin.js'
import creatorAgentRoutes from './routes/creator-agent.js'
// Legacy social-review routes are intentionally not mounted during the Douyin OpenAPI migration.
import { isRemoteLoginSessionOwner } from './services/social-review/serverBrowserService.js'
import backupRoutes from './routes/backup.js'
import rolesRoutes from './routes/roles.js'
import permissionsRoutes from './routes/permissions.js'
import workflowTemplatesRoutes from './routes/workflow-templates.js'
import notificationsRoutes from './routes/notifications.js'
import systemSettingsRoutes from './routes/system-settings.js'
import dailyReportsRoutes from './routes/daily-reports.js'
import reportSummariesRoutes from './routes/report-summaries.js'
import reportsRoutes from './routes/reports.js'
import retrospectivesRoutes from './routes/retrospectives.js'
import anonymousFeedbackRoutes, { anonymousFeedbackAdminRouter } from './routes/anonymous-feedback.js'
import collaborationDashboardRoutes from './routes/collaboration-dashboard.js'
import collaborationUxRoutes from './routes/collaboration-ux.js'
import contentIntelligenceRoutes from './routes/content-intelligence.js'
import contentGenerationRoutes from './routes/content-generation.js'
import contentOrchestratorRoutes from './routes/content-orchestrator.js'
import homeDashboardRoutes from './routes/home-dashboard.js'
import { COLLABORATION_EVENTS } from '../src/collaboration/core/events.js'
import {
  handleAwarenessUpdate,
  handleDocumentUpdate,
  handleTyping,
  heartbeat,
  joinRoom as joinCollaborationRoom,
  leaveAllRooms,
  leaveRoom as leaveCollaborationRoom,
  lockRoom as lockCollaborationRoom,
  unlockRoom as unlockCollaborationRoom,
} from './collaboration/core/roomManager.js'
import { autoSnapshot } from './collaboration/recovery/documentSnapshot.js'
import { cleanupInactiveRooms } from './collaboration/yjs/documentStore.js'
import { collaborationAccessPolicy } from './collaboration/access/CollaborationAccessPolicy.js'
import type { User } from './types/index.js'
import {
  closeCollaborationSocketAdapter,
  configureCollaborationSocketAdapter,
} from './collaboration/coordination/socketAdapter.js'
import { SessionService } from './modules/auth/session/session.service.js'
import { SqliteSessionRepository } from './modules/auth/session/session.sqlite-repository.js'
import { appVersion } from './config/index.js'
import {
  SocketAuthService,
  createSocketAuthMiddleware,
  isMobileSocketEligibleUser,
  isSocketV1EligibleUser,
  readSocketAuthBridgeEnabled,
} from './modules/auth/socket/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const appRuntimeConfig = resolveAppRuntimeConfig()

const app: express.Application = express()

// Production is client -> Caddy -> Node: trust exactly one proxy hop. Do not use `true`,
// which would let a public client supply an arbitrary X-Forwarded-For address.
app.set('trust proxy', appRuntimeConfig.trustProxyHops)

// 自动检测 HTTPS 证书（局域网桌面通知需要 HTTPS）
const certsDir = path.join(__dirname, '..', 'certs')
const keyPath = path.join(certsDir, 'server.key')
const certPath = path.join(certsDir, 'server.cert')
let server: http.Server
if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
  const sslOptions = {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
  }
  server = https.createServer(sslOptions, app)
  apiLogger.info({ module: 'server', operation: 'transport.configured', protocol: 'https' }, 'api.server.transport_configured')
} else {
  server = http.createServer(app)
  apiLogger.info({ module: 'server', operation: 'transport.configured', protocol: 'http' }, 'api.server.transport_configured')
  apiLogger.warn({ module: 'server', operation: 'desktop_notifications.require_https' }, 'api.server.https_required_for_desktop_notifications')
}

export { server }
let stopAutoSnapshot: (() => void) | null = null
let inactiveRoomCleanupTimer: NodeJS.Timeout | null = null
let shutdownPromise: Promise<void> | null = null

const allowedOrigins = appRuntimeConfig.allowedOrigins

export const io = new Server(server, {
  // Cap a single Socket.IO payload well below the HTTP JSON ceiling. This
  // limits parser allocation before application-level validation runs.
  maxHttpBufferSize: 1_000_000,
  pingTimeout: 20_000,
  cors: {
    origin: (origin, callback) => {
      if (isAllowedRequestOrigin(origin, allowedOrigins)) return callback(null, true)
      callback(new Error('CORS not allowed'))
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
  allowRequest: (req, callback) => {
    callback(null, isAllowedRequestOrigin(req.headers.origin, allowedOrigins))
  },
})

const socketLifecycleObserver = new SocketLifecycleObserver()

const socketAuthService = new SocketAuthService({
  verifyLegacyToken: verifyToken,
  verifyAccessTokenV1,
  findUserById: async (userId) => {
    const record = await queryOne<Record<string, unknown>>(
      'SELECT id, username, role, name, enabled FROM users WHERE id = ?',
      [userId],
    )
    if (!record) return null
    return {
      id: Number(record.id),
      username: String(record.username),
      role: String(record.role),
      name: String(record.name),
      enabled: Number(record.enabled),
    }
  },
  sessionService: new SessionService({ repository: new SqliteSessionRepository() }),
})

type SocketHandshakeLike = {
  headers?: {
    origin?: string
  }
}

function getSocketOrigin(socket: { handshake?: SocketHandshakeLike }) {
  const origin = socket.handshake?.headers?.origin
  if (!origin) return 'unknown'
  try {
    const parsed = new URL(origin)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : 'unknown'
  } catch {
    return 'unknown'
  }
}

function getSocketTransport(socket: { conn?: { transport?: { name?: string } } }) {
  const transport = socket.conn?.transport?.name
  return transport === 'polling' || transport === 'websocket' || transport === 'webtransport' ? transport : 'unknown'
}

function getEngineConnectionId(socket: Socket): string | undefined {
  return (socket.conn as unknown as { id?: string }).id
}

function getEngineRequestTransport(requestUrl?: string): string {
  if (!requestUrl) return 'unknown'
  try {
    const transport = new URL(requestUrl, 'http://socket.local').searchParams.get('transport')
    return transport === 'polling' || transport === 'websocket' || transport === 'webtransport' ? transport : 'unknown'
  } catch {
    return 'unknown'
  }
}

function logSocketAuthFailed(
  reason: string,
  socket: { id?: string; handshake?: SocketHandshakeLike & { auth?: unknown }; conn?: { transport?: { name?: string } } },
) {
  const auth = socket.handshake?.auth as Record<string, unknown> | undefined
  const safeReason = /^[a-z0-9_:-]{1,64}$/i.test(reason) ? reason : 'unknown'
  const authMode = auth?.mode === 'legacy' || auth?.mode === 'v1-web' || auth?.mode === 'v1-mobile'
    ? auth.mode
    : undefined
  apiLogger.warn({
    module: 'socket',
    operation: 'authentication.failed',
    reason: safeReason,
    origin: getSocketOrigin(socket),
    transport: getSocketTransport(socket),
    hasToken: typeof auth?.token === 'string' && auth.token.length > 0,
    authMode,
  }, 'api.socket.authentication_failed')
}

io.engine.on('connection_error', (error: Error & {
  code?: number
  context?: unknown
  req?: http.IncomingMessage
}) => {
  const context = error.context as { status?: unknown } | undefined
  const status = typeof context?.status === 'number' ? context.status : null
  const category = socketLifecycleObserver.engineConnectionError({
    code: error.code,
    message: error.message,
    requestUrl: error.req?.url,
    httpStatus: status,
    proxied: Boolean(error.req?.headers['x-forwarded-proto']),
  })
  apiLogger.warn({
    module: 'socket',
    operation: 'engine.connection_error',
    ...(typeof error.code === 'number' ? { error: { code: `ENGINE_${error.code}` } } : {}),
    category,
    transport: getEngineRequestTransport(error.req?.url),
    httpStatus: status,
  }, 'api.socket.connection_error')
})

const corsOptions: cors.CorsOptionsDelegate<Request> = (req, callback) => {
  callback(null, {
    origin: (origin, allow) => {
      if (isAllowedRequestOrigin(origin, allowedOrigins)) return allow(null, true)
      allow(new Error('CORS not allowed'))
    },
    credentials: true,
  })
}

app.use(requestId)
app.use('/api', requestObservability())
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      fontSrc: ["'self'", 'data:'],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: ["'self'", 'https:', 'wss:'],
      upgradeInsecureRequests: [],
    },
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}))
app.use('/api', (_req, res, next) => {
  const originalJson = res.json.bind(res)
  res.json = ((payload: unknown) => originalJson(
    res.statusCode >= 500 ? sanitizeServerErrorPayload(payload, _req.requestId) : payload,
  )) as typeof res.json
  next()
})
app.use('/api', cors(corsOptions))
app.use(express.json({ limit: HTTP_JSON_BODY_LIMIT, verify: (req, _res, buffer) => { (req as Request & { rawBody?: Buffer }).rawBody = buffer } }))
app.use(express.urlencoded({ extended: true, limit: HTTP_JSON_BODY_LIMIT }))
app.use('/internal', requireDirectLoopback)
app.get('/internal/auth-rollout/runtime', (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  return res.json({ runtime: authRolloutRuntimeReadiness() })
})

app.get('/internal/socket-lifecycle/summary', (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json({ summary: socketLifecycleObserver.getSummary() })
})

app.get('/internal/ops/runtime', (req, res) => {
  const memory = process.memoryUsage()
  res.setHeader('Cache-Control', 'no-store')
  res.json({ uptimeSeconds: process.uptime(), memory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal } })
})
app.use('/internal/metrics/auth', createAuthMetricsHttpRouter(
  authMetricsPrometheusExporter,
  readAuthMetricsHttpConfig(),
))

// 生产环境：服务前端静态文件
const distPath = path.join(__dirname, '..', 'dist')
app.use(express.static(distPath, {
  setHeaders: (res, filePath) => {
    const relativePath = path.relative(distPath, filePath).replace(/\\/g, '/')
    const isHtmlEntry = relativePath === 'index.html'
    const isHashedAsset = /^assets\/.+\.[a-z0-9]{8,}\.(js|mjs|css)$/i.test(relativePath)

    if (isHtmlEntry) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
    } else if (isHashedAsset) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    }

    if (filePath.endsWith('.js')) res.setHeader('Content-Type', 'application/javascript')
    if (filePath.endsWith('.mjs')) res.setHeader('Content-Type', 'application/javascript')
    if (filePath.endsWith('.css')) res.setHeader('Content-Type', 'text/css')
    if (filePath.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm')
  },
}))

app.use('/api/', apiLimiter)
app.use('/api/auth', authRoutes)
app.use('/api/topics', topicResourcesRoutes)
app.use('/api/topics', topicsRoutes)
app.use('/api/productions', productionResourcesRoutes)
app.use('/api/drama', dramaRoutes)
app.use('/api/docs', openApiRouter)
app.use('/api/v1/auth-rollout', authRolloutGovernanceRouter)
if (appRuntimeConfig.topicsV1Enabled) {
  app.use('/api/v1/topics', v1TopicsRouter)
}
if (appRuntimeConfig.authV1Enabled) {
  const authV1Module = createAuthV1Module(appRuntimeConfig.authRefreshPepper)
  app.use('/api/v1/auth', authV1Module.router)
}
app.use('/api/users', usersRoutes)
app.use('/api/messages', messagesRoutes)
app.use('/api/analytics', analyticsRoutes)
app.use('/api/resources', resourcesRoutes)
app.use('/api/resource-center', resourceCenterRoutes)
app.use('/api/workflow', workflowRoutes)
app.use('/api/inspirations', inspirationsRoutes)
app.use('/api/templates', templatesRoutes)
app.use('/api/achievements', achievementsRoutes)
app.use('/api/announcements', announcementsRoutes)
app.use('/api/pomodoro', pomodoroRoutes)
app.use('/api/calendar', calendarRoutes)
app.use('/api/export', exportRoutes)
app.use('/api/douyin', douyinRoutes)
app.use('/api/creator-agent', creatorAgentRoutes)
app.use('/api/backup', backupRoutes)
app.use('/api/roles', rolesRoutes)
app.use('/api/permissions', permissionsRoutes)
app.use('/api/workflow-templates', workflowTemplatesRoutes)
app.use('/api/notifications', notificationsRoutes)
app.use('/api/system-settings', systemSettingsRoutes)
app.use('/api/daily-reports', dailyReportsRoutes)
app.use('/api/report-summaries', reportSummariesRoutes)
app.use('/api/reports', reportsRoutes)
app.use('/api/retrospectives', retrospectivesRoutes)
app.use('/api/anonymous-feedback', anonymousFeedbackRoutes)
app.use('/api/admin/anonymous-feedback', anonymousFeedbackAdminRouter)
app.use('/api/collaboration', collaborationDashboardRoutes)
app.use('/api/collaboration/ux', collaborationUxRoutes)
app.use('/api/content/intelligence', contentIntelligenceRoutes)
app.use('/api/content/generation', contentGenerationRoutes)
app.use('/api/content/os', contentOrchestratorRoutes)
app.use('/api/dashboard', homeDashboardRoutes)

app.use(
  '/api/health',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    void req

    if (!getProcessReadiness().ready) {
      res.status(503).json({
        success: false,
        status: 'unhealthy',
        service: 'xmt-api',
        version: appVersion,
        environment: appRuntimeConfig.environment,
        time: new Date().toISOString(),
        database: { ok: false },
      })
      return
    }

    try {
      await queryOne('SELECT 1 as ok')
      res.status(200).json({
        success: true,
        status: 'ok',
        service: 'xmt-api',
        version: appVersion,
        environment: appRuntimeConfig.environment,
        time: new Date().toISOString(),
        database: {
          ok: true,
        },
      })
    } catch {
      res.status(503).json({
        success: false,
        status: 'degraded',
        service: 'xmt-api',
        version: appVersion,
        environment: appRuntimeConfig.environment,
        time: new Date().toISOString(),
        database: {
          ok: false,
        },
      })
    }
  }),
)

app.use(requestErrorHandler)

// 404 处理：API 路由返回 JSON，其他返回前端 index.html
app.use((req: Request, res: Response) => {
  if (req.path.startsWith('/api/v1/')) {
    sendV1Error(req, res, { code: 'RESOURCE_NOT_FOUND', message: '暂时找不到此功能，请刷新页面后重试' }, 404)
    return
  }
  if (req.path.startsWith('/api/')) {
    res.status(404).json({
      success: false,
      error: '暂时找不到此功能，请刷新页面后重试',
    })
  } else if (req.path.match(/\.(js|mjs|css|wasm|png|jpg|svg|ico|woff2?)$/)) {
    // 资源文件请求但未找到，返回 404 而不是 SPA fallback
    res.status(404).end()
  } else {
    // SPA 路由：所有非 API 请求返回 index.html
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
    res.sendFile(path.join(distPath, 'index.html'))
  }
})

setSocketIO(io)

io.use(createSocketAuthMiddleware(socketAuthService, {
  enabled: readSocketAuthBridgeEnabled(),
  isV1EligibleUser: (user) => isSocketV1EligibleUser(user),
  isMobileEligibleUser: (user) => isMobileSocketEligibleUser(user),
  onFailure: (reason, socket) => logSocketAuthFailed(reason, socket),
}))

io.on('connection', (socket) => {
  const socketUser = socket.data.user as { id: number; role: string } | undefined

  if (!socketUser) {
    socket.disconnect(true)
    return
  }

  const connectionId = socketLifecycleObserver.connected({
    engineSid: getEngineConnectionId(socket),
    transport: socket.conn.transport.name,
  })
  socket.data.socketLifecycleConnectionId = connectionId
  socket.conn.on('upgrade', (transport) => socketLifecycleObserver.upgraded(getEngineConnectionId(socket), transport.name))

  socket.join(`user_${socketUser.id}`)

  if (socketUser.role === 'admin' || socketUser.role === 'director') {
    socket.join(ADMIN_SOCKET_ROOM)
  }

  socket.on('join', (room: string) => {
    if (PUBLIC_SOCKET_ROOMS.has(room)) {
      socket.join(room)
    }
  })

  socket.on('leave', (room: string) => {
    if (PUBLIC_SOCKET_ROOMS.has(room)) {
      socket.leave(room)
    }
  })

  socket.on('social-login:join', async (sessionId: string) => {
    if (socketUser.role !== 'admin') return
    if (!/^[0-9a-f-]{16,}$/i.test(String(sessionId))) return
    const session = await queryOne('SELECT account_id FROM social_login_sessions WHERE id = ?', [sessionId])
    if (session && isRemoteLoginSessionOwner(sessionId, socketUser.id)) socket.join(`social-login-session-${sessionId}`)
  })

  socket.on(COLLABORATION_EVENTS.JOIN, (payload) => {
    void joinCollaborationRoom(io, socket, payload)
  })

  socket.on(COLLABORATION_EVENTS.LEAVE, (payload) => {
    const roomId = typeof payload === 'string' ? payload : String(payload?.roomId || '')
    void leaveCollaborationRoom(io, socket, roomId)
  })

  socket.on(COLLABORATION_EVENTS.HEARTBEAT, (payload) => {
    const roomId = typeof payload === 'string' ? payload : String(payload?.roomId || '')
    heartbeat(io, socket, roomId)
  })

  socket.on(COLLABORATION_EVENTS.UPDATE, (payload, acknowledge) => {
    const acknowledgeUpdate = typeof acknowledge === 'function' ? acknowledge : undefined
    void handleDocumentUpdate(io, socket, payload, acknowledgeUpdate).catch((error) => {
      apiLogger.error({
        module: 'collaboration',
        operation: 'update_handler.failed',
        error: { code: 'UPDATE_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
      }, 'api.collaboration.update_handler_failed')
      const reason = 'Collaboration update could not be confirmed'
      socket.emit(COLLABORATION_EVENTS.CONFLICT_DETECTED, { roomId: payload?.roomId, code: 'UPDATE_FAILED', reason, timestamp: Date.now() })
      acknowledgeUpdate?.({ ok: false, code: 'UPDATE_FAILED', reason })
    })
  })

  socket.on(COLLABORATION_EVENTS.AWARENESS_UPDATE, (payload) => {
    void handleAwarenessUpdate(io, socket, payload).catch(() => {
      apiLogger.warn({ module: 'collaboration', operation: 'awareness.failed' }, 'api.collaboration.awareness_failed')
    })
  })

  socket.on(COLLABORATION_EVENTS.TYPING, (payload) => {
    void handleTyping(io, socket, payload)
  })

  socket.on(COLLABORATION_EVENTS.DOC_LOCKED, (payload) => {
    void (async () => {
      const socketUser = socket.data.user as User | undefined
      const roomId = String(payload?.roomId || payload?.docId || '')
      if (!socketUser || !await collaborationAccessPolicy.canManageDocument(socketUser, roomId)) return
      await lockCollaborationRoom(io, roomId, String(payload?.reason || 'Document locked'), String(socketUser.id))
    })()
  })

  socket.on(COLLABORATION_EVENTS.DOC_UNLOCKED, (payload) => {
    void (async () => {
      const socketUser = socket.data.user as User | undefined
      const roomId = String(payload?.roomId || payload?.docId || '')
      if (!socketUser || !await collaborationAccessPolicy.canManageDocument(socketUser, roomId)) return
      await unlockCollaborationRoom(io, roomId, String(socketUser.id))
    })()
  })

  socket.on('disconnect', (reason) => {
    socketLifecycleObserver.disconnected({ engineSid: getEngineConnectionId(socket), reason })
    void leaveAllRooms(io, socket)
  })

  socket.on('socket:lifecycle:reconnect', (payload: unknown) => {
    const attempt = typeof payload === 'object' && payload !== null ? (payload as { attempt?: unknown }).attempt : 0
    socketLifecycleObserver.reconnect(getEngineConnectionId(socket), attempt)
  })
})

export async function startServer() {
  await initDatabase()
  const coordination = await configureCollaborationSocketAdapter(io)
  apiLogger.info({
    module: 'collaboration',
    operation: 'coordination.configured',
    mode: coordination.mode,
    instanceCount: coordination.instanceCount,
  }, 'api.collaboration.coordination_configured')

  try {
    const { port: PORT, host: HOST } = resolveServerBinding()

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        reject(error)
      }

      server.once('error', onError)
      server.listen(PORT, HOST, () => {
        server.off('error', onError)
        const protocol = server instanceof https.Server ? 'https' : 'http'
        apiLogger.info({ module: 'server', operation: 'listener.ready', protocol, port: PORT }, 'api.server.listener_ready')
        resolve()
      })
    })
  } catch (error) {
    closeCollaborationSocketAdapter()
    throw error
  }

  if (coordination.mode === 'single' || coordination.instanceCount === 1) {
    stopAutoSnapshot = autoSnapshot(30000, (snapshot) => {
      io.to(snapshot.docId).emit(COLLABORATION_EVENTS.SNAPSHOT_CREATED, {
        docId: snapshot.docId,
        snapshotId: snapshot.id,
        version: snapshot.version,
        createdAt: snapshot.createdAt,
      })
    })
  } else {
    // These snapshots only live in process memory. The persisted SQLite
    // checkpoint is authoritative in multi-instance mode, so independent
    // workers must not announce divergent ephemeral snapshots.
    apiLogger.info({ module: 'collaboration', operation: 'ephemeral_snapshots.disabled' }, 'api.collaboration.ephemeral_snapshots_disabled')
  }

  inactiveRoomCleanupTimer = setInterval(() => {
    cleanupInactiveRooms()
  }, 60 * 1000)

  // Backups are intentionally scheduled by the locked systemd/CLI entrypoint,
  // not by every Web process. API backups remain permission guarded and locked.

}

export function shutdownServer(reason: string) {
  if (shutdownPromise) return shutdownPromise
  markProcessUnhealthy(reason === 'UNHANDLED_REJECTION' ? 'UNHANDLED_REJECTION' : 'SERVER_SHUTTING_DOWN')
  shutdownPromise = (async () => {
    stopAutoSnapshot?.()
    stopAutoSnapshot = null
    if (inactiveRoomCleanupTimer) clearInterval(inactiveRoomCleanupTimer)
    inactiveRoomCleanupTimer = null
    closeCollaborationSocketAdapter()
    try {
      await io.close()
    } finally {
      closeDatabase()
    }
  })()
  return shutdownPromise
}

export function forceCloseServerConnections() {
  markProcessUnhealthy('FORCED_SERVER_SHUTDOWN')
  stopAutoSnapshot?.()
  stopAutoSnapshot = null
  if (inactiveRoomCleanupTimer) clearInterval(inactiveRoomCleanupTimer)
  inactiveRoomCleanupTimer = null
  closeCollaborationSocketAdapter()
  io.disconnectSockets(true)
  if (server.listening) {
    try {
      server.close((error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
          apiLogger.error({
            module: 'server',
            operation: 'forced_listener_close_failed',
            error: { code: 'FORCED_LISTENER_CLOSE_FAILED', name: error.name || 'UnknownError' },
          }, 'api.server.forced_listener_close_failed')
        }
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') throw error
    }
  }
  server.closeAllConnections()
  closeDatabase()
}

function installShutdownSignal(signal: 'SIGINT' | 'SIGTERM') {
  process.once(signal, () => {
    apiLogger.info({ module: 'server', operation: 'shutdown.requested', signal }, 'api.server.shutdown_requested')
    void shutdownServer(signal).then(() => {
      process.exitCode = 0
    }).catch((error: unknown) => {
      apiLogger.error({
        module: 'server',
        operation: 'shutdown.failed',
        signal,
        error: { code: 'SERVER_SHUTDOWN_FAILED', name: error instanceof Error ? error.name : 'UnknownError' },
      }, 'api.server.shutdown_failed')
      process.exitCode = 1
    })
  })
}

installShutdownSignal('SIGINT')
installShutdownSignal('SIGTERM')

export default app
