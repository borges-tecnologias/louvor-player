// Músicas offline e comunicação com o Service Worker.
import { state, emit } from '../lib/store.js';
import { streamUrl } from '../lib/api.js';
import { toast } from '../ui/feedback.js';

state.pinned = new Set();
const idFromUrl = (u) => Number(new URL(u, location.href).searchParams.get('id')) || null;
let progressHandler = null;

/**
 * O Service Worker ativo — mesmo quando ele ainda não controla esta página
 * (recarregamento forçado com Ctrl+F5, primeira visita, logo após atualizar o app).
 */
async function swTarget() {
  const c = navigator.serviceWorker;
  if (!c) return null;
  if (c.controller) return c.controller;
  try {
    const reg = await Promise.race([c.ready, new Promise((r) => setTimeout(() => r(null), 6000))]);
    const sw = reg?.active || null;
    sw?.postMessage({ type: 'CLAIM' }); // pede para assumir a página sem recarregar
    return sw;
  } catch { return null; }
}

export async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
    navigator.serviceWorker.addEventListener('message', onMessage);
    // Novo Service Worker assumiu: a página já é a versão atual (arquivos versionados),
    // então não recarregamos (isso interromperia a música); só sincronizamos a lista offline.
    navigator.serviceWorker.addEventListener('controllerchange', () => setTimeout(refreshCached, 500));
    const ready = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) ready.active?.postMessage({ type: 'CLAIM' });
    refreshCached();
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  } catch (e) {
    console.warn('Service Worker indisponível', e);
  }
}

function ask(type, payload = {}) {
  return new Promise(async (resolve) => {
    const sw = await swTarget();
    if (!sw) return resolve(null);
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 8000);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
    sw.postMessage({ type, ...payload }, [ch.port2]);
  });
}

export async function refreshCached() {
  const res = await ask('GET_CACHED');
  if (!res) return;
  state.pinned = new Set((res.pinned || []).map(idFromUrl).filter(Boolean));
  state.cached = new Set([...state.pinned, ...(res.auto || []).map(idFromUrl).filter(Boolean)]);
  emit('offline');
  // Uma vez por sessão: garante as letras das músicas salvas (inclusive as salvas antes deste recurso).
  if (!lyricsChecked && state.pinned.size && navigator.onLine) {
    lyricsChecked = true;
    setTimeout(() => import('./lyrics.js').then((m) => m.warmLyrics([...state.pinned])).catch(() => {}), 8000);
  }
}
let lyricsChecked = false;

function onMessage(e) {
  const d = e.data || {};
  if (d.type === 'CACHE_PROGRESS') {
    const id = idFromUrl(d.url || '');
    if (id && d.ok) { state.pinned.add(id); state.cached.add(id); }
    progressHandler?.(d);
    emit('offline:progress', d);
    if (d.done === d.total) { emit('offline'); progressHandler = null; }
  } else if (d.type === 'PREFETCHED') {
    const id = idFromUrl(d.url || '');
    if (id) { state.cached.add(id); emit('offline'); }
  }
}

/** Salva músicas no aparelho para ouvir sem internet. */
export async function pin(ids, onProgress, { silent = false } = {}) {
  ids = [].concat(ids).map(Number).filter((id) => !state.pinned.has(id));
  if (!ids.length) { if (!silent) toast('Essas músicas já estão salvas offline.', 'success'); return; }
  const sw = await swTarget();
  if (!sw) {
    if (!silent) toast(!('serviceWorker' in navigator)
      ? 'Este navegador não permite salvar músicas offline (em aba anônima isso fica desativado).'
      : 'O modo offline ainda está sendo preparado. Tente de novo em alguns segundos.', 'warning');
    return;
  }
  await requestPersistence();
  progressHandler = onProgress || null;
  sw.postMessage({ type: 'CACHE_SONGS', urls: ids.map(streamUrl) });
  // Letras junto com as músicas, para ler sem internet.
  import('./lyrics.js').then((m) => m.warmLyrics(ids)).catch(() => {});
  if (!silent) toast(ids.length > 1 ? `Salvando ${ids.length} músicas offline...` : 'Salvando offline...', 'info');
}

export async function unpin(ids) {
  ids = [].concat(ids).map(Number);
  await ask('UNCACHE_SONGS', { urls: ids.map(streamUrl) });
  await refreshCached();
}

export async function clearAll() {
  await ask('CLEAR_AUDIO_CACHE');
  await refreshCached();
}

export async function clearWebCache() { await ask('CLEAR_WEB_CACHE'); }

export async function storageInfo() {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  return { usage: est?.usage || 0, quota: est?.quota || 0, persisted: !!persisted };
}

export async function requestPersistence() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* ignore */ }
}

export const fmtBytes = (b) => b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.round(b / 1048576)} MB`;

addEventListener('online', () => { state.online = true; emit('network', true); });
addEventListener('offline', () => { state.online = false; emit('network', false); });
