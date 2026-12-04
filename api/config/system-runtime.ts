export type SystemRuntimeConfig = {
  environment: string;
  logLevel: string;
  androidPushEnabled: boolean;
  creatorAgentBindingKeyV1: string;
  instanceId: string;
};

/** Resolve process-wide operating settings while keeping existing defaults. */
export function readSystemRuntimeConfig(env: NodeJS.ProcessEnv = process.env): SystemRuntimeConfig {
  const environment = env.NODE_ENV || 'development';
  return {
    environment,
    logLevel: env.LOG_LEVEL || (environment === 'test' ? 'silent' : 'info'),
    androidPushEnabled: env.XMT_ANDROID_PUSH_ENABLED === 'true',
    creatorAgentBindingKeyV1: env.XMT_CREATOR_AGENT_BINDING_KEY_V1 || '',
    instanceId: env.XMT_INSTANCE_ID?.trim() || env.HOSTNAME?.trim() || 'unknown',
  };
}
