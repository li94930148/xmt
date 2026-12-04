import { authenticate } from '../middleware/auth';
import { createAsyncRouter } from '../middleware/async-router';
import { noStoreResponse } from '../middleware/no-store';
import { beijingNow, queryAll, execute, runInTransaction } from '../database/utils';
import { readSystemRuntimeConfig } from '../config/system-runtime.js';
import { sendError, sendSafeServerError, sendSuccess } from '../utils/response.js';

const router = createAsyncRouter();

function boundedString(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function isAndroidPushEnabled() {
  return readSystemRuntimeConfig().androidPushEnabled;
}

// Registration prepares a device for a future push provider. No token is logged
// and no notification is sent from this endpoint.
router.post('/mobile-devices', authenticate, async (req, res) => {
  const platform = boundedString(req.body?.platform, 16);
  const deviceId = boundedString(req.body?.deviceId, 128);
  const pushToken = boundedString(req.body?.pushToken, 4096) || null;
  const appVersion = boundedString(req.body?.appVersion, 64) || null;
  if (platform !== 'android' || !deviceId) return sendError(res, 'Android 设备标识不合法', 400);
  try {
    const now = beijingNow();
    await execute(`
      INSERT INTO mobile_devices (user_id, platform, device_id, push_token, app_version, last_seen_at, revoked_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(user_id, platform, device_id) DO UPDATE SET
        push_token = excluded.push_token, app_version = excluded.app_version,
        last_seen_at = ?, revoked_at = NULL
    `, [req.user!.id, platform, deviceId, pushToken, appVersion, now, now]);
    return sendSuccess(res, { registered: true }, '移动设备登记成功');
  } catch (error) {
    return sendSafeServerError(res, '移动设备登记失败', 'notifications.mobile_device_register', error);
  }
});

router.delete('/mobile-devices/:deviceId', authenticate, async (req, res) => {
  const deviceId = boundedString(req.params.deviceId, 128);
  if (!deviceId) return sendError(res, 'Android 设备标识不合法', 400);
  try {
    await execute('UPDATE mobile_devices SET revoked_at = ? WHERE user_id = ? AND platform = ? AND device_id = ?', [beijingNow(), req.user!.id, 'android', deviceId]);
    return sendSuccess(res, { revoked: true }, '移动设备注销成功');
  } catch (error) {
    return sendSafeServerError(res, '移动设备注销失败', 'notifications.mobile_device_revoke', error);
  }
});

// 获取当前用户的通知偏好
router.get('/preferences', noStoreResponse, authenticate, async (req, res) => {
  try {
    const userId = req.user?.id;

    const preferences = await queryAll(`
      SELECT * FROM notification_preferences
      WHERE user_id = ?
      ORDER BY channel, event_type
    `, [userId]);

    sendSuccess(res, preferences);
  } catch (error) {
    sendSafeServerError(res, '获取通知偏好失败', 'notifications.preferences', error);
  }
});

// 更新通知偏好
router.put('/preferences', authenticate, async (req, res) => {
  try {
    const userId = req.user?.id;
    const { preferences } = req.body;

    if (!preferences || !Array.isArray(preferences)) {
      return sendError(res, '请提供偏好设置列表', 400);
    }

    // 先整体校验再落库：否则遇到非法输入时旧偏好已被清空，回滚前会短暂处于"已删未建"状态
    for (const pref of preferences) {
      if (typeof pref?.channel !== 'string' || !pref.channel.trim()) {
        return sendError(res, '通知渠道不合法', 400);
      }
      if (typeof pref?.event_type !== 'string' || !pref.event_type.trim()) {
        return sendError(res, '通知事件类型不合法', 400);
      }
    }

    // 清空旧偏好与写入新偏好必须原子完成。此前是 DELETE 后逐条 INSERT 且无事务，
    // 任意一条 INSERT 失败都会让用户永久丢失自己的通知偏好配置。
    await runInTransaction(async (tx) => {
      await tx.execute(`DELETE FROM notification_preferences WHERE user_id = ?`, [userId]);
      for (const pref of preferences) {
        await tx.execute(
          `INSERT INTO notification_preferences (user_id, channel, event_type, enabled, config) VALUES (?, ?, ?, ?, ?)`,
          [userId, pref.channel, pref.event_type, pref.enabled ? 1 : 0, pref.config || null]
        );
      }
    });

    sendSuccess(res, undefined, '通知偏好更新成功');
  } catch (error) {
    sendSafeServerError(res, '更新通知偏好失败', 'notifications.preferences_update', error);
  }
});

// 获取支持的通知渠道
router.get('/channels', noStoreResponse, authenticate, async (_req, res) => {
  sendSuccess(res, [
    { id: 'web', name: '站内通知', description: '通过站内消息中心接收通知' },
    { id: 'email', name: '邮件通知', description: '通过邮件接收通知（需配置邮箱）' },
    { id: 'webhook', name: 'Webhook', description: '通过 HTTP 回调接收通知' },
    { id: 'android_push', name: 'Android 推送', enabled: isAndroidPushEnabled(), description: isAndroidPushEnabled() ? 'Android 推送提供方已启用。' : '需由管理员启用 XMT_ANDROID_PUSH_ENABLED 并配置 Firebase。' },
  ]);
});

// 获取支持的事件类型
router.get('/events', noStoreResponse, authenticate, async (_req, res) => {
  sendSuccess(res, [
    { id: 'topic_created', name: '选题创建', description: '有新选题被创建时通知' },
    { id: 'topic_audited', name: '选题审核', description: '选题被审核时通知' },
    { id: 'topic_assigned', name: '任务指派', description: '被指派为选题负责人时通知' },
    { id: 'status_changed', name: '状态变更', description: '选题状态发生变化时通知' },
    { id: 'comment_added', name: '新评论', description: '有新评论时通知' },
    { id: 'deadline_approaching', name: '截止日期提醒', description: '选题截止日期临近时通知' },
  ]);
});

export default router;
