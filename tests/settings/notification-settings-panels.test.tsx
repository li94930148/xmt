import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'vitest';
import { defaultSystemSettings } from '../../src/lib/systemSettings';
import AppearanceSettingsPanel from '../../src/pages/notificationSettings/AppearanceSettingsPanel';
import ManagedSystemSettingsPanel from '../../src/pages/notificationSettings/ManagedSystemSettingsPanel';
import NotificationPreferencesPanel from '../../src/pages/notificationSettings/NotificationPreferencesPanel';
import PasswordSettingsPanel from '../../src/pages/notificationSettings/PasswordSettingsPanel';
import ProfileSettingsPanel from '../../src/pages/notificationSettings/ProfileSettingsPanel';

const styles = {
  textPrimary: 'text-primary',
  textMuted: 'text-muted',
  textSecondary: 'text-secondary',
  input: 'xmt-field',
  bgTertiary: 'bg-tertiary',
  border: 'border-soft',
  hoverBg: 'hover-bg',
  card: 'xmt-card',
  buttonPrimary: 'xmt-btn xmt-btn-primary',
  buttonSecondary: 'xmt-btn xmt-btn-secondary',
};

test('password panel preserves labeled controls, visibility state, and lock messaging', () => {
  const markup = renderToStaticMarkup(createElement(PasswordSettingsPanel, {
    styles,
    oldPassword: '',
    newPassword: '',
    confirmPassword: '',
    showOldPassword: false,
    showNewPassword: true,
    showConfirmPassword: false,
    saving: false,
    outcomeUnknown: true,
    recoveryReady: false,
    hasRecoveryMarker: false,
    outcomeMessage: '密码修改结果尚未确认。',
    onOldPasswordChange: () => undefined,
    onNewPasswordChange: () => undefined,
    onConfirmPasswordChange: () => undefined,
    onToggleOldPassword: () => undefined,
    onToggleNewPassword: () => undefined,
    onToggleConfirmPassword: () => undefined,
    onRefreshRecovery: () => undefined,
    onChangePassword: () => undefined,
  }));

  assert.match(markup, /id="settings-current-password"[^>]*type="password"[^>]*disabled=""/);
  assert.match(markup, /id="settings-new-password"[^>]*type="text"[^>]*disabled=""/);
  assert.match(markup, /aria-label="显示当前密码"/);
  assert.match(markup, /aria-label="隐藏新密码"/);
  assert.match(markup, /role="alert"/);
  assert.match(markup, /密码修改结果尚未确认。/);
  assert.match(markup, /重新读取恢复记录/);
  assert.match(markup, /结果待核实/);
});

test('appearance panel preserves controlled theme and font size fields', () => {
  const markup = renderToStaticMarkup(createElement(AppearanceSettingsPanel, {
    styles,
    theme: 'light',
    fontSize: 18,
    onThemeChange: () => undefined,
    onFontSizeChange: () => undefined,
    onSave: () => undefined,
  }));

  assert.match(markup, /id="appearance-theme"[^>]*aria-label="主题"/);
  assert.match(markup, /<option value="light" selected="">浅色模式<\/option>/);
  assert.match(markup, /<option value="18" selected="">18px<\/option>/);
  assert.match(markup, /aria-pressed="true"/);
  assert.match(markup, /保存个人偏好/);
});

test('profile panel keeps fields locked while a save outcome needs verification', () => {
  const markup = renderToStaticMarkup(createElement(ProfileSettingsPanel, {
    styles,
    name: '小明',
    email: 'user@example.test',
    saving: false,
    recovery: { kind: 'unknown', message: '资料更新结果尚未确认。', hasCurrentUser: true },
    recoveryNotice: '',
    recoveryStorageReady: true,
    actorIdPresent: true,
    onNameChange: () => undefined,
    onEmailChange: () => undefined,
    onVerifyRecovery: () => undefined,
    onRestoreCurrent: () => undefined,
    onConfirmRecovery: () => undefined,
    onSave: () => undefined,
  }));

  assert.match(markup, /role="alert"/);
  assert.match(markup, /id="settings-profile-name"[^>]*disabled=""/);
  assert.match(markup, /id="settings-profile-email"[^>]*disabled=""/);
  assert.match(markup, /只读重新核实/);
  assert.match(markup, /载入服务器资料/);
  assert.match(markup, /disabled=""[^>]*>.*结果待核实/s);
});

test('profile panel exposes explicit recovery actions only for matching recovery states', () => {
  const markup = renderToStaticMarkup(createElement(ProfileSettingsPanel, {
    styles,
    name: '小明',
    email: 'user@example.test',
    saving: false,
    recovery: { kind: 'conflict', message: '服务器资料已变化。', hasCurrentUser: true },
    recoveryNotice: '',
    recoveryStorageReady: true,
    actorIdPresent: true,
    onNameChange: () => undefined,
    onEmailChange: () => undefined,
    onVerifyRecovery: () => undefined,
    onRestoreCurrent: () => undefined,
    onConfirmRecovery: () => undefined,
    onSave: () => undefined,
  }));

  assert.match(markup, /role="status"/);
  assert.match(markup, /载入服务器资料/);
  assert.match(markup, /确认覆盖服务器资料/);
  assert.doesNotMatch(markup, /重新读取恢复记录/);
});

test('notification panel preserves enabled state and locks changes while outcome is unknown', () => {
  const markup = renderToStaticMarkup(createElement(NotificationPreferencesPanel, {
    styles,
    desktopNotify: {
      supported: false,
      permission: 'denied',
      enabled: false,
      soundEnabled: true,
      requestPermission: async () => 'denied',
      toggleEnabled: () => undefined,
      toggleSound: () => undefined,
      notify: () => undefined,
      testSound: () => undefined,
    },
    channels: [{ id: 'email', name: '邮箱', description: '邮件提醒' }],
    events: [{ id: 'review', name: '待我审核', description: '选题需要审核' }],
    preferences: [{ channel: 'email', event_type: 'review', enabled: true }],
    saving: false,
    loading: false,
    loaded: true,
    loadError: '',
    recovery: { kind: 'unknown', message: '通知偏好保存结果尚未确认。' },
    recoveryStorageReady: true,
    onSave: () => undefined,
    onTogglePreference: () => undefined,
    onRefresh: () => undefined,
    onVerifyRecovery: () => undefined,
    onRestoreCurrent: () => undefined,
    onConfirmRecovery: () => undefined,
  }));

  assert.match(markup, /桌面通知与提示音/);
  assert.match(markup, /通知偏好保存结果尚未确认。/);
  assert.match(markup, /只读重新核实/);
  assert.match(markup, /aria-label="待我审核，邮箱"[^>]*aria-pressed="true"[^>]*disabled=""/);
  assert.match(markup, /已启用/);
});

test('notification panel offers explicit restore and overwrite actions for conflicts', () => {
  const markup = renderToStaticMarkup(createElement(NotificationPreferencesPanel, {
    styles,
    desktopNotify: {
      supported: false,
      permission: 'granted',
      enabled: true,
      soundEnabled: false,
      requestPermission: async () => 'granted',
      toggleEnabled: () => undefined,
      toggleSound: () => undefined,
      notify: () => undefined,
      testSound: () => undefined,
    },
    channels: [],
    events: [],
    preferences: [],
    saving: false,
    loading: false,
    loaded: true,
    loadError: '',
    recovery: { kind: 'conflict', message: '' },
    recoveryStorageReady: true,
    onSave: () => undefined,
    onTogglePreference: () => undefined,
    onRefresh: () => undefined,
    onVerifyRecovery: () => undefined,
    onRestoreCurrent: () => undefined,
    onConfirmRecovery: () => undefined,
  }));

  assert.match(markup, /role="status"/);
  assert.match(markup, /服务器当前通知偏好与本页设置不同/);
  assert.match(markup, /载入服务器设置/);
  assert.match(markup, /确认覆盖服务器设置/);
});

test('managed system and login panels preserve controlled fields and saving locks', () => {
  const callbacks = {
    onSystemChange: () => undefined,
    onBrandingChange: () => undefined,
    onLoginChange: () => undefined,
    onLogoUpload: () => undefined,
    onLogoRemove: () => undefined,
    onSave: () => undefined,
  };
  const systemMarkup = renderToStaticMarkup(createElement(ManagedSystemSettingsPanel, {
    section: 'system',
    settings: defaultSystemSettings,
    styles,
    locked: true,
    saving: false,
    ...callbacks,
  }));
  const loginMarkup = renderToStaticMarkup(createElement(ManagedSystemSettingsPanel, {
    section: 'login',
    settings: defaultSystemSettings,
    styles,
    locked: true,
    saving: false,
    ...callbacks,
  }));

  assert.match(systemMarkup, /系统设置/);
  assert.match(systemMarkup, /id="settings-system-name"[^>]*disabled=""/);
  assert.match(systemMarkup, /id="system-default-theme"[^>]*disabled=""/);
  assert.match(systemMarkup, /保存系统设置/);
  assert.match(loginMarkup, /登录页设置/);
  assert.match(loginMarkup, /id="settings-login-layout"[^>]*disabled=""/);
  assert.match(loginMarkup, /id="settings-login-welcomeTitle"/);
});

test('managed branding panel preserves live logo preview and explicit save controls', () => {
  const settings = {
    ...defaultSystemSettings,
    branding: { ...defaultSystemSettings.branding, logo: 'data:image/png;base64,AAAA' },
  };
  const markup = renderToStaticMarkup(createElement(ManagedSystemSettingsPanel, {
    section: 'branding',
    settings,
    styles,
    locked: false,
    saving: false,
    onSystemChange: () => undefined,
    onBrandingChange: () => undefined,
    onLoginChange: () => undefined,
    onLogoUpload: () => undefined,
    onLogoRemove: () => undefined,
    onSave: () => undefined,
  }));

  assert.match(markup, /品牌设置/);
  assert.match(markup, /src="data:image\/png;base64,AAAA"/);
  assert.match(markup, /type="file"[^>]*accept="image\/\*"/);
  assert.match(markup, /移除 Logo/);
  assert.match(markup, /保存品牌设置/);
});
