export type RuntimeEnvironment = 'web-development' | 'web-production';

const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '');

export function getRuntimeEnvironment(): RuntimeEnvironment {
  return import.meta.env.DEV ? 'web-development' : 'web-production';
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  return configured ? trimTrailingSlash(configured) : '/api';
}

export function getSocketBaseUrl(): string {
  const configured = import.meta.env.VITE_SOCKET_BASE_URL?.trim();
  return configured ? trimTrailingSlash(configured) : window.location.origin;
}

export function openExternalUrl(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}
