export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'yesilpuan-app');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String((data as { error?: string }).error || 'API_ERROR'),
      String((data as { message?: string }).message || `Sunucu hatası (${res.status})`)
    );
  }
  return data as T;
}

export const api = {
  get: <T>(url: string, token?: string | null) => requestJson<T>(url, { method: 'GET' }, token),
  post: <T>(url: string, body?: unknown, token?: string | null) =>
    requestJson<T>(url, { method: 'POST', body: body ? JSON.stringify(body) : undefined }, token),
  patch: <T>(url: string, body?: unknown, token?: string | null) =>
    requestJson<T>(url, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }, token),
  delete: <T>(url: string, token?: string | null) =>
    requestJson<T>(url, { method: 'DELETE' }, token),
};
