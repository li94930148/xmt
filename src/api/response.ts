type ResponseRecord = Record<string, unknown>;

function asRecord(payload: unknown): ResponseRecord | null {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as ResponseRecord
    : null;
}

export function getApiErrorMessage(payload: unknown, fallback: string): string {
  const record = asRecord(payload);
  if (typeof record?.message === 'string' && record.message.trim()) return record.message;
  if (typeof record?.error === 'string' && record.error.trim()) return record.error;
  const nestedError = asRecord(record?.error);
  if (typeof nestedError?.message === 'string' && nestedError.message.trim()) return nestedError.message;
  return fallback;
}

/** Read the standardized API envelope while remaining compatible with legacy endpoint payloads. */
export function unwrapApiResponse<T>(payload: unknown, fallback = '请求失败'): T {
  const record = asRecord(payload);
  if (record?.success === false) throw new Error(getApiErrorMessage(payload, fallback));
  if (record?.success === true && Object.prototype.hasOwnProperty.call(record, 'data')) return record.data as T;
  return payload as T;
}

/** Parse an API JSON body and preserve legacy payloads for callers migrating gradually. */
export async function readApiPayload(response: Response, fallback: string): Promise<unknown> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(fallback);
  }

  const record = asRecord(payload);
  if (!response.ok || record?.success === false) {
    throw new Error(getApiErrorMessage(payload, fallback));
  }
  return payload;
}

export async function readApiResponse<T>(response: Response, fallback: string): Promise<T> {
  return unwrapApiResponse<T>(await readApiPayload(response, fallback), fallback);
}
