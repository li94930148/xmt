/** Accept only complete, positive, safe integer record IDs from URLs. */
export function parseProductionRouteId(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export const INVALID_PRODUCTION_LINK_MESSAGE = '创作链接中的编号无效，请返回创作管理重新选择。';
