/**
 * Louvor Player — aplicação web (PWA)
 * Inicialização instantânea a partir do cache local, depois sincroniza com o servidor.
 */
import { html, icon, $, on, transition } from './lib/dom.js';
import { state, listen, emit, setTracks, setPlaylists, setCategories, loadCachedLibrary, track } from './lib/store.js';
import { api } from './lib/api.js';
import { initials, isIOS } from './lib/util.js';
import { player } from './player/player.js';
import './player/fx.js';
import { registerSW, refreshCached } from './features/offline.js';
import { timer } from './features/prayer-timer.js';
import { resumeRoom, room } from './features/room.js';
import { initPlayerUI, openNowPlaying, timerSheet } from './ui/player-ui.js';
import { toast } from './ui/feedback.js';
import { anyOverlay } from './ui/overlay.js';
import { toggleFavorite } from './ui/actions.js';
import { applyTheme } from './views/settings.js';
import { addMenu } from './views/library.js';

import home from './views/home.js';
import library from './views/library.js';
import collection from './views/collection.js';
import search from './views/search.js';
import prayer, { roomView } from './views/prayer.js';
import settings from './views/settings.js';
import admin from './views/admin.js';

const BOOT = window.APP || {};
state.user = BOOT.user;
state.isRealAdmin = !!BOOT.isRealAdmin;
document.documentElement.dataset.version = BOOT.version || '';
applyTheme(state.user?.theme);

/* ======================================================================= */
/* Roteador                                                                */
/* ======================================================================= */
const ROUTES = [
  [/^\/?(home)?$/, () => [home, {}], 'home'],
  [/^\/library$/, () => [library, {}], 'library'],
  [/^\/search$/, () => [search, {}], 'search'],
  [/^\/favorites$/, () => [collection, { kind: 'favorites' }], 'library'],
  [/^\/offline$/, () => [collection, { kind: 'offline' }], 'library'],
  [/^\/playlist\/([\w-]+)$/, (m) => [collection, { kind: 'playlist', id: m[1] }], 'library', (m) => `playlist:${m[1]}`],
  [/^\/category\/(\d+)$/, (m) => [collection, { kind: 'category', id: m[1] }], 'library'],
  [/^\/prayer$/, () => [prayer, {}], 'prayer'],
  [/^\/room\/([\w-]+)$/, (m) => [roomView, { code: m[1] }], 'prayer'],
  [/^\/settings$/, () => [settings, {}], 'settings'],
  [/^\/admin$/, () => [admin, {}], 'admin'],
];

const viewEl = $('#view');
let cleanup = null;
let currentKey = '';
let currentView = null;
let currentParams = null;

function route() {
  const raw = location.hash.replace(/^#/, '') || '/home';
  const [path, qs = ''] = raw.split('?');
  const query = new URLSearchParams(qs);
  for (const [re, make, nav, keyFn] of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    const [view, params] = make(m);
    currentKey = keyFn ? keyFn(m) : nav;
    transition(() => {
      cleanup?.();
      cleanup = null;
      viewEl.innerHTML = '';
      viewEl.style.animation = 'none';
      void viewEl.offsetWidth;
      viewEl.style.animation = '';
      currentView = view;
      currentParams = { ...params, query };
      cleanup = view.render(viewEl, currentParams) || null;
      scrollTo({ top: 0 });
    });
    document.title = `${view.title} • Louvor Player`;
    $('[data-topbar-title]').textContent = view.title === 'Coleção' ? '' : view.title;
    markNav(nav, currentKey);
    return;
  }
  location.hash = '#/home';
}

function markNav(nav, key) {
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on_ = a.dataset.nav === nav || a.dataset.nav === key;
    if (on_) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

/* ======================================================================= */
/* Estrutura: barra lateral, abas, topo                                    */
/* ======================================================================= */
const favCount = () => { let n = 0; for (const t of state.tracks.values()) if (t.favorita) n++; return n; };
/** Atualiza só os contadores (barato: roda a cada favorito/música nova). */
function updateCounts() {
  const f = $('#sidebar [data-fav-count]');
  if (f) f.textContent = favCount() || '';
  const l = $('#sidebar [data-lib-count]');
  if (l) l.textContent = state.order.length || '';
}
function renderSidebar() {
  const u = state.user;
  const own = state.playlists.filter((p) => !p.is_smart);
  $('#sidebar').innerHTML = String(html`
    <a class="sb-brand" href="#/home"><img src="assets/img/icon-192.png" alt=""><span>Louvor Player<small>Louvor e oração</small></span></a>
    <a class="sb-link" href="#/home" data-nav="home">${icon('home')}Início</a>
    <a class="sb-link" href="#/search" data-nav="search">${icon('search')}Buscar</a>
    <a class="sb-link" href="#/library" data-nav="library">${icon('library-music')}Biblioteca<span class="count" data-lib-count>${state.order.length || ''}</span></a>
    <a class="sb-link" href="#/prayer" data-nav="prayer">${icon('self-improvement')}Oração${room.code ? html`<span class="badge" style="margin-left:auto">ao vivo</span>` : ''}</a>
    ${state.isRealAdmin ? html`<a class="sb-link" href="#/admin" data-nav="admin">${icon('admin-panel-settings')}Administração</a>` : ''}
    <div class="sb-section"><span>Playlists</span><button class="icon-btn sm" data-a="add" type="button" aria-label="Adicionar">${icon('add', 'sm')}</button></div>
    <nav class="sb-playlists">
      <a class="sb-link" href="#/favorites" data-nav="favorites">${icon('favorite')}<span>Favoritas</span><span class="count" data-fav-count>${favCount() || ''}</span></a>
      ${state.pinned?.size ? html`<a class="sb-link" href="#/offline">${icon('offline-pin')}<span>Offline</span><span class="count">${state.pinned.size}</span></a>` : ''}
      ${own.map((p) => html`<a class="sb-link" href="#/playlist/${p.id}" data-nav="playlist:${p.id}">${icon('queue-music')}<span>${p.name}</span><span class="count">${p.track_count}</span></a>`)}
    </nav>
    <a class="sb-user" href="#/settings" data-nav="settings">
      ${u?.avatar ? html`<img class="avatar" src="${u.avatar}" alt="">` : html`<span class="avatar">${initials(u?.nome)}</span>`}
      <span class="who"><b>${u?.nome}</b><small>Ajustes e perfil</small></span>${icon('settings', 'sm')}
    </a>`);
  markNav(null, currentKey);
  const nav = currentKey.split(':')[0];
  markNav(nav === 'playlist' ? 'library' : nav, currentKey);
}

function renderChrome() {
  const u = state.user;
  $('#topbar').innerHTML = String(html`
    <a class="brand" href="#/home"><img src="assets/img/icon-192.png" alt=""><span class="brand-text">Louvor</span></a>
    <span class="topbar-title" data-topbar-title></span>
    <button class="icon-btn" data-a="add" type="button" aria-label="Adicionar músicas">${icon('add')}</button>
    <button class="icon-btn" data-a="timer" type="button" aria-label="Tempo de oração">${icon('timer')}</button>
    <a class="icon-btn only-mobile" href="#/settings" aria-label="Ajustes">${u?.avatar ? html`<img class="avatar" style="width:32px;height:32px" src="${u.avatar}" alt="">` : html`<span class="avatar" style="width:32px;height:32px;font-size:12px">${initials(u?.nome)}</span>`}</a>`);
  $('#tabbar').innerHTML = String(html`
    ${[['home', 'Início', 'home'], ['search', 'Buscar', 'search'], ['library', 'Biblioteca', 'library-music'], ['prayer', 'Oração', 'self-improvement'], ['settings', 'Ajustes', 'settings']].map(([k, label, ic]) => html`
      <a class="tab" href="#/${k}" data-nav="${k}">${icon(ic, 'i-out')}${icon(['home', 'library-music', 'self-improvement', 'settings'].includes(ic) ? `${ic}-fill` : ic, 'i-fill')}<span>${label}</span></a>`)}`);
  if (u?.is_impersonating) {
    const b = document.createElement('div');
    b.className = 'imp-banner';
    b.innerHTML = String(html`${icon('visibility')}<span>Você está vendo como <b>${u.nome}</b>.</span><button class="btn btn-sm" data-a="stop-imp" type="button">Voltar ao meu usuário</button>`);
    viewEl.before(b);
  }
}

on(document, 'click', '[data-a="add"]', (e) => { if (e.target.closest('#topbar, #sidebar')) addMenu(); });
on(document, 'click', '#topbar [data-a="timer"]', () => timerSheet());
on(document, 'click', '[data-a="stop-imp"]', async () => {
  try { await api('stop_masquerade', { body: {} }); } catch { /* segue */ }
  localStorage.removeItem('ibmp3.player');
  location.href = './';
});

// Topo com fundo ao rolar
const sentinel = document.createElement('div');
sentinel.style.cssText = 'position:absolute;top:0;height:1px;width:1px';
document.body.prepend(sentinel);
sentinel.style.height = '24px';
new IntersectionObserver(([e]) => $('#topbar').classList.toggle('is-stuck', !e.isIntersecting)).observe(sentinel);

/* ======================================================================= */
/* Destaque da faixa tocando                                               */
/* ======================================================================= */
function markCurrent() {
  const id = player.currentId;
  document.querySelectorAll('.track[data-id]').forEach((el) => {
    const cur = Number(el.dataset.id) === id;
    el.classList.toggle('is-current', cur);
    el.classList.toggle('is-paused', cur && !player.playing);
  });
}
listen('player:track', markCurrent);
listen('player:state', markCurrent);

/* ======================================================================= */
/* Rede, sessão e atalhos                                                  */
/* ======================================================================= */
function networkBanner() {
  let b = $('#offline-banner');
  if (state.online) { b?.remove(); return; }
  if (!b) {
    b = document.createElement('div');
    b.id = 'offline-banner';
    b.className = 'offline-banner';
    b.innerHTML = String(html`${icon('wifi-off')}Offline • tocando músicas salvas`);
    document.body.append(b);
  }
}
listen('network', (on_) => { networkBanner(); if (on_) { toast('Conexão restabelecida.', 'success'); sync(); } });

let expiredShown = false;
addEventListener('auth:expired', () => {
  if (expiredShown) return;
  expiredShown = true;
  toast('Sua sessão expirou. Entre novamente.', 'warning', { duration: 6000 });
  setTimeout(() => { location.href = './'; }, 2500);
});

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector('dialog[open]')) return;
  const k = e.key;
  if (k === ' ' || k === 'k') { e.preventDefault(); player.toggle(); }
  else if (k === 'ArrowRight' && e.shiftKey) player.next();
  else if (k === 'ArrowLeft' && e.shiftKey) player.prev();
  else if (k === 'ArrowRight') player.seekBy(5);
  else if (k === 'ArrowLeft') player.seekBy(-5);
  else if (k === 'ArrowUp') { e.preventDefault(); player.setVolume(player.volume + 0.05); }
  else if (k === 'ArrowDown') { e.preventDefault(); player.setVolume(player.volume - 0.05); }
  else if (k === 'l' || k === 'L') { if (player.currentId) toggleFavorite(player.currentId); }
  else if (k === 'f' || k === 'F') openNowPlaying();
  else if (k === 'c' || k === 'C') import('./features/worship.js').then((m) => m.openWorship());
  else if (k === 's' || k === 'S') player.setShuffle();
  else if (k === 'r' || k === 'R') player.cycleRepeat();
  else if (k === '/') { e.preventDefault(); location.hash = '#/search'; }
  else if (k === 'Escape' && anyOverlay() && !document.querySelector('dialog[open]')) history.back(); // janelas já tratam o Esc
});

/* ======================================================================= */
/* Dados                                                                   */
/* ======================================================================= */
async function sync() {
  try {
    const data = await api('bootstrap');
    state.user = { ...state.user, ...data.user };
    state.isRealAdmin = !!data.is_real_admin;
    setTracks(data.tracks);
    setPlaylists(data.playlists);
    setCategories(data.categories);
    state.playlistTracks.clear();
    return data;
  } catch (e) {
    if (e.status === 401) return null;
    if (!state.order.length) viewEl.innerHTML = String(html`<div class="empty">${icon('wifi-off')}<h3>Sem conexão</h3><p>Conecte-se à internet para carregar sua biblioteca pela primeira vez.</p><button class="btn btn-primary" onclick="location.reload()" type="button">Tentar novamente</button></div>`);
    return null;
  }
}

async function boot() {
  renderChrome();
  initPlayerUI();
  const hadCache = loadCachedLibrary();
  renderSidebar();

  // Deep link de convite: ?room=CODIGO
  const params = new URLSearchParams(location.search);
  const roomCode = params.get('room');
  if (roomCode) {
    history.replaceState(null, '', `${location.pathname}#/room/${encodeURIComponent(roomCode.toUpperCase())}`);
  }

  if (hadCache) {
    player.restore();
    route();
    sync().then((d) => { if (d) timer.restore(d.prayer_timer); });
  } else {
    viewEl.innerHTML = '<div class="skeleton" style="height:44px;width:60%;margin:20px 0"></div>' + '<div class="skeleton sk-track"></div>'.repeat(8);
    const d = await sync();
    if (d) { timer.restore(d.prayer_timer); player.restore(); }
    route();
  }

  addEventListener('hashchange', route);
  listen('playlists', renderSidebar);
  listen('library', updateCounts);
  // Início mostra recentes, playlists e "joias": redesenha quando músicas mudam (editar, excluir, importar).
  let homeTimer = null;
  listen('library', () => {
    clearTimeout(homeTimer);
    homeTimer = setTimeout(() => {
      if (currentKey !== 'home' || !currentView) return;
      const y = window.scrollY;
      cleanup?.();
      cleanup = currentView.render(viewEl, currentParams) || null;
      window.scrollTo(0, y);
    }, 150);
  });
  listen('offline', renderSidebar);
  listen('room', () => renderSidebar());
  listen('library', () => { const c = $('#sidebar .sb-link[data-nav="library"] .count'); if (c) c.textContent = state.order.length; });
  networkBanner();

  await registerSW();
  if (!roomCode) resumeRoom();
  warmCache();
  // Retoma o acompanhamento de importações do YouTube iniciadas antes (ex.: app fechado no meio).
  setTimeout(() => import('./features/importer.js').then((m) => m.watchImports()), 4000);

  // Atualiza a biblioteca quando o app volta ao primeiro plano depois de um tempo.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 10 * 60 * 1000) { sync(); refreshCached(); }
  });

  if (isIOS && !navigator.standalone && !localStorage.getItem('ibmp3.iosTip')) {
    setTimeout(() => {
      toast('Dica: instale o app (Compartilhar → Adicionar à Tela de Início) para tocar melhor com a tela bloqueada.', 'info', { duration: 9000 });
      localStorage.setItem('ibmp3.iosTip', '1');
    }, 8000);
  }
}

/** Guarda os arquivos do app no cache para abrir offline já na próxima vez. */
function warmCache() {
  const sw = navigator.serviceWorker?.controller;
  if (!sw) return;
  const urls = new Set();
  try {
    const map = JSON.parse(document.querySelector('script[type="importmap"]')?.textContent || '{}');
    Object.values(map.imports || {}).forEach((u) => urls.add(new URL(u, location.href).href));
  } catch { /* ignore */ }
  performance.getEntriesByType('resource').forEach((r) => { if (/\/assets\//.test(r.name)) urls.add(r.name); });
  sw.postMessage({ type: 'WARM', urls: [...urls] });
}

boot();
emit('boot');
void track;
