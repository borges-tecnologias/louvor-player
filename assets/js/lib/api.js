// Cliente da API (sessão + CSRF). O mesmo backend atende o app Android via Bearer token.

const CSRF = document.querySelector('meta[name="csrf-token"]')?.content || '';

export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.status = status;
    this.data = data;
    this.offline = status === 0;
  }
}

function url(action, query) {
  const u = new URL('api.php', location.href);
  u.searchParams.set('action', action);
  for (const [k, v] of Object.entries(query || {})) if (v != null && v !== '') u.searchParams.set(k, v);
  return u;
}

async function handle(res) {
  let json = null;
  try { json = await res.json(); } catch { /* corpo não-JSON */ }
  const status = Number(res.headers.get('X-API-Status')) || json?.status || res.status;
  if (!res.ok || !json || json.success === false) {
    const msg = json?.error || json?.message || (res.status >= 500 ? 'O servidor está indisponível no momento.' : 'Não foi possível concluir a ação.');
    if (status === 401) dispatchEvent(new CustomEvent('auth:expired'));
    throw new ApiError(msg, status, json?.data ?? null);
  }
  return json;
}

/**
 * api('tracks', { query: {...} }) → data
 * api('playlist_create', { body: {...} }) → POST JSON
 */
export async function api(action, { query, body, method, signal, full = false } = {}) {
  const m = method || (body !== undefined ? 'POST' : 'GET');
  const init = { method: m, credentials: 'same-origin', signal, headers: { Accept: 'application/json' } };
  if (m !== 'GET') {
    init.headers['X-CSRF-Token'] = CSRF;
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  }
  let res;
  try {
    res = await fetch(url(action, query), init);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(navigator.onLine ? 'Falha de conexão com o servidor.' : 'Você está offline.', 0);
  }
  const json = await handle(res);
  return full ? json : json.data;
}

/** Upload com progresso real (XHR), usado para músicas e avatar. */
export function upload(action, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url(action));
    xhr.setRequestHeader('X-CSRF-Token', CSRF);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let json = null;
      try { json = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && json?.success !== false) resolve(json);
      else reject(new ApiError(json?.error || (xhr.status === 413 ? 'Arquivo grande demais para o servidor.' : 'Falha no envio.'), json?.status || xhr.status));
    };
    xhr.onerror = () => reject(new ApiError('Falha de conexão durante o envio.', 0));
    xhr.send(formData);
  });
}

export const streamUrl = (id) => url('track_stream', { id }).href;
export const downloadUrl = (id, fn = null) => url('track_download', fn ? { id, fn } : { id }).href;
export const artworkUrl = (seed, size = 512) => url('artwork', { seed, s: size }).href;
