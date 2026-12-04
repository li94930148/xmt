import pino from 'pino';
import { readSystemRuntimeConfig } from '../config/system-runtime.js';

const runtime = readSystemRuntimeConfig();
const environment = runtime.environment;

export const apiLogger = pino({
  name: 'xmt-api',
  level: runtime.logLevel,
  base: {
    service: 'xmt-api',
    environment,
  },
  redact: {
    paths: [
      'password',
      'token',
      'accessToken',
      'refreshToken',
      'authorization',
      'cookie',
      'headers.authorization',
      'headers.cookie',
      'req.headers.authorization',
      'req.headers.cookie',
    ],
    censor: '[REDACTED]',
  },
});
