import { createLoginRolloutPolicy, readLoginRolloutPolicyConfig } from '../rollout/login-rollout-policy.js';
import { isMobileAuthEligibleUser, resolveAuthRolloutRuntimeConfig } from '../../../config/auth-rollout-runtime.js';
import { getRuntimeEnvironment } from '../../../config/runtime-environment.js';

export type SocketBridgeGateStatus = {
  socketBridgeEnabled: boolean;
  socketBridgeApproval: boolean;
  socketV1EligibleUserCount: number;
  currentMode: 'legacy' | 'allowlist';
};

export function readSocketProductionBridgeGate(env: NodeJS.ProcessEnv = getRuntimeEnvironment()): SocketBridgeGateStatus {
  const runtime = resolveAuthRolloutRuntimeConfig(env);
  const loginPolicy = readLoginRolloutPolicyConfig(env);
  const socketBridgeEnabled = runtime.socketBridgeEnabled;
  const socketBridgeApproval = runtime.socketBridgeApproval;
  if (env.NODE_ENV !== 'production') {
    return {
      socketBridgeEnabled,
      socketBridgeApproval,
      socketV1EligibleUserCount: loginPolicy.allowlistedUserIds.size,
      currentMode: socketBridgeEnabled ? 'allowlist' : 'legacy',
    };
  }
  const productionAllowed = env.NODE_ENV !== 'production' || socketBridgeApproval;
  const allowlistMode = loginPolicy.enabled && loginPolicy.mode === 'allowlist';
  return {
    socketBridgeEnabled: socketBridgeEnabled && productionAllowed && allowlistMode,
    socketBridgeApproval,
    socketV1EligibleUserCount: allowlistMode ? loginPolicy.allowlistedUserIds.size : 0,
    currentMode: socketBridgeEnabled && productionAllowed && allowlistMode ? 'allowlist' : 'legacy',
  };
}

export function isSocketV1EligibleUser(user: { id: number; role?: string | null }, env: NodeJS.ProcessEnv = getRuntimeEnvironment()): boolean {
  const decision = createLoginRolloutPolicy(env).decide(user);
  return decision.mode === 'v1-web' && decision.reason === 'allowlist';
}

export function isMobileSocketEligibleUser(user: { id: number; enabled?: number | boolean }, env: NodeJS.ProcessEnv = getRuntimeEnvironment()): boolean {
  const runtime = resolveAuthRolloutRuntimeConfig(env);
  return runtime.mobileSocketEnabled && isMobileAuthEligibleUser(user, env);
}
