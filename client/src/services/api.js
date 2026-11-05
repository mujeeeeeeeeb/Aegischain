// Central API client: ALL requests and token handling live here, not in components.
const BASE_URL = '/api';
const TOKEN_KEY = 'aegischain.token';

// sessionStorage: cleared when the tab closes. Trade-off: any XSS could read it (see README).
export const tokenStore = {
  get() {
    try { return sessionStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  set(token) {
    try { sessionStorage.setItem(TOKEN_KEY, token); } catch { /* storage unavailable */ }
  },
  clear() {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
  },
};

export class ApiClientError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN', fields } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

// AuthContext registers a callback so any expired/invalid token on a protected call logs the user out.
let unauthorizedHandler = null;
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export async function request(path, { method = 'GET', body, auth = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = tokenStore.get();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiClientError('Cannot reach the AegisChain server. Check that the backend is running.', { code: 'NETWORK_ERROR' });
  }

  let data = null;
  try { data = await response.json(); } catch { /* empty or non-JSON body */ }

  if (!response.ok) {
    if (response.status === 401 && auth && unauthorizedHandler) unauthorizedHandler();
    const err = data?.error;
    throw new ApiClientError(err?.message || 'Something went wrong. Try again.', {
      status: response.status,
      code: err?.code,
      fields: err?.fields,
    });
  }
  return data;
}
