const sensitiveEnvironmentKey = /TOKEN|SECRET|PASSWORD|DATABASE|DB_PATH|REDIS|DOUYIN|AWS|GOOGLE|API_BASE|JWT|COOKIE|PRIVATE_KEY|XMT_RUNTIME/i;

export function isSensitiveTestEnvironmentKey(key: string) {
  return sensitiveEnvironmentKey.test(key);
}

export function createSanitizedTestEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized = { ...environment };
  for (const key of Object.keys(sanitized)) {
    if (isSensitiveTestEnvironmentKey(key)) delete sanitized[key];
  }
  sanitized.NODE_ENV = 'test';
  sanitized.CI = 'true';
  return sanitized;
}

export async function withSanitizedTestEnvironment<T>(operation: () => Promise<T> | T): Promise<T> {
  const original = { ...process.env };
  const sanitized = createSanitizedTestEnvironment(process.env);
  for (const key of Object.keys(process.env)) {
    if (!Object.prototype.hasOwnProperty.call(sanitized, key)) delete process.env[key];
  }
  Object.assign(process.env, sanitized);
  try {
    return await operation();
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!Object.prototype.hasOwnProperty.call(original, key)) delete process.env[key];
    }
    Object.assign(process.env, original);
  }
}
