export type JwtRuntimeConfig = {
  secret: string | undefined;
  v1Issuer: string;
  v1Audience: string;
};

/** Read JWT settings from one environment object while preserving legacy defaults. */
export function readJwtRuntimeConfig(env: NodeJS.ProcessEnv = process.env): JwtRuntimeConfig {
  return {
    secret: env.JWT_SECRET,
    v1Issuer: env.JWT_V1_ISSUER?.trim() || 'xmt-api',
    v1Audience: env.JWT_V1_AUDIENCE?.trim() || 'xmt-clients',
  };
}

export function requireJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = readJwtRuntimeConfig(env).secret;
  if (!secret) throw new Error('JWT_SECRET_MISSING');
  return secret;
}
