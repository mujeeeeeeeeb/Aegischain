// Central API client: ALL requests and token handling live here, not in components.
const BASE_URL = '/api';
const TOKEN_KEY = 'aegischain.token';
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const DEFAULT_UPLOAD_TIMEOUT_MS = 60_000;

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

async function fetchWithTimeout(url, options, timeoutMs) {
  const effectiveTimeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new ApiClientError('Request timed out. Please try again.', { code: 'TIMEOUT' });
    }
    throw new ApiClientError('Cannot reach the AegisChain server. Check that the backend is running.', { code: 'NETWORK_ERROR' });
  } finally {
    clearTimeout(timer);
  }
}

export async function request(
  path,
  { method = 'GET', body, auth = false, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}
) {
  const headers = {};
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isFormData) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth) {
    const token = tokenStore.get();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetchWithTimeout(
    `${BASE_URL}${path}`,
    {
      method,
      headers,
      body: isFormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    },
    timeoutMs
  );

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

export async function requestBlob(path, { auth = true, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}) {
  const headers = {};
  if (auth) {
    const token = tokenStore.get();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetchWithTimeout(`${BASE_URL}${path}`, { method: 'GET', headers }, timeoutMs);

  if (!response.ok) {
    if (response.status === 401 && auth && unauthorizedHandler) unauthorizedHandler();
    let data = null;
    try { data = await response.json(); } catch { /* non-JSON error */ }
    const err = data?.error;
    throw new ApiClientError(err?.message || 'Could not download document. Try again.', {
      status: response.status,
      code: err?.code,
    });
  }

  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match ? match[1] : 'document';
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  const blob = await response.blob();
  return { blob, filename, contentType };
}

export function uploadWithProgress(
  path,
  formData,
  { auth = true, onProgress, timeoutMs = DEFAULT_UPLOAD_TIMEOUT_MS } = {}
) {
  if (typeof XMLHttpRequest === 'undefined') {
    return request(path, { method: 'POST', body: formData, auth, timeoutMs });
  }

  const effectiveTimeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_UPLOAD_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanup = () => {
      xhr.onload = null;
      xhr.onerror = null;
      xhr.ontimeout = null;
      xhr.onabort = null;
      if (xhr.upload) {
        xhr.upload.onprogress = null;
      }
    };

    const settleResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    xhr.open('POST', `${BASE_URL}${path}`);
    xhr.timeout = effectiveTimeout;

    if (auth) {
      const token = tokenStore.get();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    if (typeof onProgress === 'function' && xhr.upload) {
      xhr.upload.onprogress = (event) => {
        if (settled) return;
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };
    }

    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText || 'null'); } catch { /* non-JSON */ }

      if (xhr.status >= 200 && xhr.status < 300) {
        settleResolve(data);
        return;
      }

      if (xhr.status === 401 && auth && unauthorizedHandler) unauthorizedHandler();
      const err = data?.error;
      settleReject(
        new ApiClientError(err?.message || 'Upload failed. Try again.', {
          status: xhr.status,
          code: err?.code,
          fields: err?.fields,
        })
      );
    };

    xhr.ontimeout = () => {
      settleReject(new ApiClientError('Upload timed out. Please try again.', { code: 'TIMEOUT' }));
    };

    xhr.onabort = () => {
      settleReject(new ApiClientError('Upload was aborted.', { code: 'ABORTED' }));
    };

    xhr.onerror = () => {
      settleReject(
        new ApiClientError('Cannot reach the AegisChain server. Check that the backend is running.', {
          code: 'NETWORK_ERROR',
        })
      );
    };

    xhr.send(formData);
  });
}
