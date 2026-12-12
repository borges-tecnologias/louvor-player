/* Service Worker — Louvor Player v1
 *
 * Caches:
 *  • PINNED  (mp3-player-audio-v1): músicas salvas offline pelo usuário (preservado das versões antigas)
 *  • AUTO    : próximas faixas pré-carregadas (LRU) — garantem a troca de música com a tela desligada
 *  • SHELL   : HTML/CSS/JS/fontes/ícones (arquivos versionados com ?v=)
 *  • API     : últimas respostas de leitura da API (abrir o app sem internet)
 *  • IMG     : capas e avatares
 */
const VERSION = '1.0.6';
const PINNED = 'mp3-player-audio-v1';
const AUTO = 'mp3-player-audio-auto-v1';
const SHELL = `ibmp3-shell-${VERSION}`;
const API = 'ibmp3-api-v1';
const IMG = 'ibmp3-img-v1';
const AUTO_LIMIT = 12;
const IMG_LIMIT = 400;
const KEEP = [PINNED, AUTO, SHELL, API, IMG];
const API_CACHEABLE = new Set(['bootstrap', 'tracks', 'playlists', 'categories', 'lyrics', 'prayer_stats', 'me', 'get_lyrics']);

self.addEventListener('install', (event) => {
  // Assume o controle imediatamente (substitui também o SW v40 antigo); o app recarrega
  // a página só quando nada estiver tocando.
  self.skipWaiting();
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(['./assets/icons.svg', './manifest.json']).catch(() => {})));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (!KEEP.includes(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

/* --- Utilitários ---------------------------------------------------------- */
function isApi(url) { return url.origin === self.location.origin && url.pathname.endsWith('/api.php'); }
function audioKey(url) {
  const id = url.searchParams.get('id');
  return `${url.origin}${url.pathname}?action=track_stream&id=${id}`;
}
async function matchAudio(key) {
  return (await (await caches.open(PINNED)).match(key)) || (await (await caches.open(AUTO)).match(key)) || null;
}
async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}
async function broadcast(msg) {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(msg);
}
function timeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** Responde a partir do cache honrando o cabeçalho Range (seek offline). */
async function rangeFromCache(request, cached) {
  const blob = await cached.blob();
  const size = blob.size;
  const type = cached.headers.get('Content-Type') || 'audio/mpeg';
  const range = request.headers.get('Range');
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (!range) return new Response(blob, { status: 200, headers: { ...base, 'Content-Length': String(size) } });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = 0, end = size - 1;
  if (m) {
    if (m[1] === '' && m[2] !== '') start = Math.max(0, size - Number(m[2]));
    else { start = Number(m[1] || 0); if (m[2] !== '') end = Math.min(Number(m[2]), size - 1); }
  }
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(blob.slice(start, end + 1, type), {
    status: 206, statusText: 'Partial Content',
    headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
  });
}

async function fetchFull(key) {
  const res = await fetch(key, { credentials: 'include', cache: 'no-store' });
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || res.status !== 200 || !type.startsWith('audio/')) throw new Error(`HTTP ${res.status}`);
  return res;
}

/* --- Fetch ---------------------------------------------------------------- */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (isApi(url)) {
    const action = url.searchParams.get('action');
    if (action === 'track_stream') { event.respondWith(audio(req, url)); return; }
    if (action === 'track_download') { event.respondWith(download(req, url)); return; }
    if (action === 'artwork') { event.respondWith(cacheFirst(req, IMG, IMG_LIMIT)); return; }
    if (API_CACHEABLE.has(action)) { event.respondWith(networkFirst(req, API, 7000)); return; }
    return;
  }

  if (req.mode === 'navigate') { event.respondWith(navigation(req)); return; }
  if (url.pathname.includes('/assets/') || url.pathname.endsWith('manifest.json')) { event.respondWith(cacheFirst(req, SHELL, 160)); return; }
  if (url.pathname.includes('/uploads/covers/') || url.pathname.includes('/uploads/avatars/')) { event.respondWith(staleWhileRevalidate(req, IMG)); return; }
});

async function audio(req, url) {
  const key = audioKey(url);
  const cached = await matchAudio(key);
  if (cached) return rangeFromCache(req, cached);
  try {
    return await fetch(req);
  } catch (e) {
    return new Response('offline', { status: 503, statusText: 'Offline' });
  }
}

/** Baixar MP3: se a música está salva no aparelho, entrega do cache (funciona sem internet). */
async function download(req, url) {
  const cached = await matchAudio(audioKey(url));
  if (cached) {
    const blob = await cached.blob();
    const name = (url.searchParams.get('fn') || `musica-${url.searchParams.get('id')}`).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'musica';
    return new Response(blob, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(blob.size),
        'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}.mp3"; filename*=UTF-8''${encodeURIComponent(name)}.mp3`,
        'Cache-Control': 'no-store',
      },
    });
  }
  try {
    return await fetch(req);
  } catch {
    return new Response('Sem internet e esta música não está salva no aparelho.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

async function cacheFirst(req, name, limit = 0) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) { await cache.put(req, res.clone()); if (limit) trim(name, limit); }
    return res;
  } catch {
    return new Response('', { status: 504 });
  }
}

async function staleWhileRevalidate(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || new Response('', { status: 504 });
}

async function networkFirst(req, name, ms) {
  const cache = await caches.open(name);
  try {
    const res = await timeout(fetch(req), ms);
    if (res.ok) await cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req);
    if (hit) {
      const h = new Headers(hit.headers);
      h.set('X-From-Cache', '1');
      return new Response(hit.body, { status: hit.status, headers: h });
    }
    return new Response(JSON.stringify({ success: false, status: 0, error: 'Você está offline.' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }
}

async function navigation(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await timeout(fetch(req), 6000);
    // Só guarda a página do app (não a tela de login).
    if (res.ok && res.headers.get('X-App-Shell') === '1') await cache.put('./', res.clone());
    return res;
  } catch {
    return (await cache.match('./')) || new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Offline</title><body style="background:#100c18;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh;text-align:center"><div><h1>Sem conexão</h1><p>Abra o app com internet uma vez para usá-lo offline.</p></div>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

/* --- Mensagens do app ----------------------------------------------------- */
let queue = Promise.resolve();

self.addEventListener('message', (event) => {
  const d = event.data || {};
  const reply = (msg) => event.ports?.[0]?.postMessage(msg);

  switch (d.type) {
    case 'SKIP_WAITING':
      self.skipWaiting();
      break;

    case 'CLAIM': // página aberta sem controle (ex.: Ctrl+F5): assume sem recarregar
      event.waitUntil(self.clients.claim());
      break;

    case 'GET_CACHED':
      event.waitUntil((async () => {
        const pinned = (await (await caches.open(PINNED)).keys()).map((r) => r.url);
        const auto = (await (await caches.open(AUTO)).keys()).map((r) => r.url);
        reply({ pinned, auto });
      })());
      break;

    case 'CACHE_SONGS': {
      const urls = (d.urls || []).map((u) => audioKey(new URL(u, self.location.href)));
      const total = urls.length;
      let done = 0;
      queue = queue.then(async () => {
        const pinned = await caches.open(PINNED);
        const auto = await caches.open(AUTO);
        const worker = async () => {
          while (urls.length) {
            const key = urls.shift();
            let ok = true;
            try {
              if (!(await pinned.match(key))) {
                const fromAuto = await auto.match(key);
                if (fromAuto) { await pinned.put(key, fromAuto); await auto.delete(key); }
                else await pinned.put(key, await fetchFull(key));
              }
            } catch { ok = false; }
            done++;
            await broadcast({ type: 'CACHE_PROGRESS', url: key, ok, done, total });
          }
        };
        await Promise.all([worker(), worker()]);
      });
      event.waitUntil(queue);
      break;
    }

    case 'UNCACHE_SONGS':
      event.waitUntil((async () => {
        const pinned = await caches.open(PINNED);
        for (const u of d.urls || []) await pinned.delete(audioKey(new URL(u, self.location.href)));
        reply({ ok: true });
      })());
      break;

    case 'PREFETCH':
      event.waitUntil((async () => {
        const auto = await caches.open(AUTO);
        for (const u of d.urls || []) {
          const key = audioKey(new URL(u, self.location.href));
          try {
            if (await matchAudio(key)) continue;
            await auto.put(key, await fetchFull(key));
            await trim(AUTO, AUTO_LIMIT);
            await broadcast({ type: 'PREFETCHED', url: key });
          } catch { /* rede indisponível: tenta de novo na próxima faixa */ }
        }
      })());
      break;

    case 'WARM':
      event.waitUntil((async () => {
        const shell = await caches.open(SHELL);
        for (const u of d.urls || []) {
          try { if (!(await shell.match(u))) { const r = await fetch(u); if (r.ok) await shell.put(u, r); } } catch { /* ignore */ }
        }
      })());
      break;

    case 'CLEAR_AUDIO_CACHE':
      event.waitUntil(Promise.all([caches.delete(PINNED), caches.delete(AUTO)]).then(() => reply({ ok: true })));
      break;

    case 'CLEAR_WEB_CACHE':
      event.waitUntil(Promise.all([caches.delete(SHELL), caches.delete(API), caches.delete(IMG)]).then(() => reply({ ok: true })));
      break;
  }
});
