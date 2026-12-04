import express from 'express';
import { createAsyncRouter } from '../../middleware/async-router';
import { loginAccountLimiter, loginIpLimiter, logFailedLogin } from '../../middleware/rateLimit.js';
import { authenticate } from '../../middleware/auth.js';
import { noStoreResponse } from '../../middleware/no-store.js';
import { passwordChangeLimiter } from '../../middleware/rateLimit.js';
import type { AuthController } from './auth.controller.js';

type LegacyAuthHandlers = Pick<AuthController, 'login' | 'logout' | 'getMe' | 'changePassword' | 'updateProfile'>;

export function createLegacyAuthRouter(controller: LegacyAuthHandlers) {
  const router = createAsyncRouter();
  router.post('/login', loginIpLimiter, loginAccountLimiter, logFailedLogin, controller.login);
  router.post('/logout', authenticate, controller.logout);
  router.get('/me', noStoreResponse, authenticate, controller.getMe);
  router.put('/profile', authenticate, controller.updateProfile);
  router.post('/change-password', passwordChangeLimiter, authenticate, controller.changePassword);
  return router;
}
