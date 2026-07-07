import { getAccessToken } from './access-token';
import { refreshAccessToken } from './api';
import { apiBaseUrl } from './env';

export interface UploadResult<T> {
  status: number;
  data?: T;
  error?: unknown;
}

/**
 * POST `multipart/form-data` to the API. The typed openapi-fetch client can't express multipart, so this
 * is a transport-only raw `fetch`: it attaches the in-memory bearer and does a single 401→refresh→retry,
 * mirroring the typed client's middleware. The caller narrows `data` to the generated DTO — the contract
 * type still comes from the OpenAPI spec (CLAUDE.md §9). Never set Content-Type; the browser adds the
 * multipart boundary.
 */
export async function uploadForm<T>(path: string, form: FormData): Promise<UploadResult<T>> {
  const send = (token: string | null): Promise<Response> =>
    fetch(`${apiBaseUrl()}${path}`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });

  let res = await send(getAccessToken());
  if (res.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) res = await send(refreshed);
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON / empty body
  }
  if (res.ok && body && typeof body === 'object' && 'data' in body) {
    return { status: res.status, data: (body as { data: T }).data };
  }
  return { status: res.status, error: body };
}
