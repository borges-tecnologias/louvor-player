// Barra do player (mini no celular / completa no computador) e player em tela cheia.
import { html, icon, raw, $, on } from '../lib/dom.js';
import { state, track, listen, setSettings } from '../lib/store.js';
import { art, fmtTime, trackPalette, haptic, isIOS } from '../lib/util.js';
import { player } from '../player/player.js';
import { downloadUrl } from '../lib/api.js';
import { timer } from '../features/prayer-timer.js';
import { getLyrics, lyricsHtml } from '../features/lyrics.js';
import { toggleFavorite, trackMenu, downloadTrack } from './actions.js';
import { sheet, toast } from './feedback.js';
import { pushOverlay, popOverlay, overlayOpen } from './overlay.js';
import { sortable } from './sortable.js';

const bar = $('#player-bar');
let np = null;          // elemento do player em tela cheia
let npPanel = null;     // 'lyrics' | 'queue' | null (painel no celular)
let sideTab = 'lyrics'; // aba lateral no computador
let seeking = false;
let showRemaining = false;

/* ======================================================================= */
/* Barra inferior                                                          */
/* ======================================================================= */
function renderBar() {
  const t = player.current;
  bar.classList.toggle('is-empty', !t);
  if (!t) { bar.innerHTML = ''; return; }
  bar.innerHTML = String(html`
    <div class="pb-now" data-a="open" role="button" tabindex="0" aria-label="Abrir player">
      ${art(t)}
      <div class="meta"><b class="t">${t.titulo}</b><span class="a">${t.artista}<span class="timer" data-timer></span></span></div>
      <button class="icon-btn sm only-desktop ${t.favorita ? 'fav-on' : ''}" data-a="fav" type="button" aria-label="Favoritar">${icon(t.favorita ? 'favorite-fill' : 'favorite', 'sm')}</button>
    </div>
    <div class="pb-center">
      <div class="row">
        <button class="icon-btn sm" data-a="shuffle" type="button" aria-label="Aleatório" aria-pressed="${player.shuffle}">${icon('shuffle', 'sm')}</button>
        <button class="icon-btn" data-a="prev" type="button" aria-label="Anterior">${icon('skip-previous-fill')}</button>
        <button class="play-btn sm" data-a="toggle" type="button" aria-label="Tocar/Pausar">${icon('play-arrow-fill')}</button>
        <button class="icon-btn" data-a="next" type="button" aria-label="Próxima">${icon('skip-next-fill')}</button>
        <button class="icon-btn sm" data-a="repeat" type="button" aria-label="Repetir" aria-pressed="${player.repeat !== 'off'}">${icon(player.repeat === 'one' ? 'repeat-one' : 'repeat', 'sm')}</button>
      </div>
      <div class="seek"><span data-cur>0:00</span><input class="range" type="range" min="0" max="1000" value="0" step="1" data-seek aria-label="Posição"><span data-dur>0:00</span></div>
    </div>
    <div class="pb-right">
      <button class="icon-btn sm autosave ${state.settings.autoOffline ? 'is-active' : ''}" data-a="autosave" type="button" aria-pressed="${state.settings.autoOffline}" title="${state.settings.autoOffline ? 'Salvando offline tudo que tocar (toque para desligar)' : 'Salvar offline automaticamente tudo que tocar'}" aria-label="Salvar offline automaticamente">${icon(state.settings.autoOffline ? 'offline-pin-fill' : 'offline-pin', 'sm')}</button>
      <button class="icon-btn sm" data-a="download" type="button" title="Baixar MP3" aria-label="Baixar MP3">${icon('download', 'sm')}</button>
      <button class="icon-btn sm" data-a="worship" type="button" title="Modo Culto" aria-label="Modo Culto">${icon('lyrics', 'sm')}</button>
      <button class="icon-btn sm" data-a="queue" type="button" title="Fila" aria-label="Fila">${icon('queue-music', 'sm')}</button>
      <button class="icon-btn sm" data-a="timer" type="button" title="Tempo de oração" aria-label="Tempo de oração">${icon('timer', 'sm')}</button>
      <button class="icon-btn sm" data-a="mute" type="button" aria-label="Volume">${icon('volume-up', 'sm')}</button>
      <input class="range" type="range" min="0" max="100" value="${Math.round(player.volume * 100)}" data-vol aria-label="Volume" style="--p:${Math.round(player.volume * 100)}">
      <button class="icon-btn sm" data-a="open" type="button" title="Tela cheia" aria-label="Tela cheia">${icon('open-in-full', 'sm')}</button>
    </div>
    <div class="pb-controls mobile">
      <button class="icon-btn ${t.favorita ? 'fav-on' : ''}" data-a="fav" type="button" aria-label="Favoritar">${icon(t.favorita ? 'favorite-fill' : 'favorite')}</button>
      <button class="icon-btn" data-a="toggle" type="button" aria-label="Tocar/Pausar">${icon('play-arrow-fill', 'lg')}</button>
      <button class="icon-btn" data-a="next" type="button" aria-label="Próxima">${icon('skip-next-fill')}</button>
    </div>
    <div class="pb-line"><i></i></div>`);
  updateState();
  updateTime();
  updateTimer();
}

/* ======================================================================= */
/* Player em tela cheia                                                    */
/* ======================================================================= */
export function openNowPlaying(panel = null) {
  if (!player.current) return;
  if (np) { if (panel) openPanel(panel); return; }
  np = document.createElement('section');
  np.className = 'np';
  np.setAttribute('role', 'dialog');
  np.setAttribute('aria-label', 'Tocando agora');
  document.body.append(np);
  document.documentElement.style.overflow = 'hidden';
  renderNp();
  bindNp();
  pushOverlay('np', closeNp);
  if (panel) openPanel(panel);
}

function closeNp() {
  if (!np) return;
  const el = np;
  np = null;
  npPanel = null;
  el.classList.add('closing');
  document.documentElement.style.overflow = '';
  el.addEventListener('animationend', () => el.remove(), { once: true });
  setTimeout(() => el.remove(), 400);
}

export const closeNowPlaying = () => popOverlay('np');

function renderNp() {
  const t = player.current;
  if (!np || !t) return;
  const ctx = player.context;
  np.innerHTML = String(html`
    <div class="np-bg">${art(t)}</div>
    <header class="np-head">
      <button class="icon-btn" data-a="close" type="button" aria-label="Fechar">${icon('keyboard-arrow-down', 'lg')}</button>
      <div class="ctx"><small>Tocando de</small><b>${ctx?.label || 'Biblioteca'}</b></div>
      <button class="icon-btn" data-a="more" type="button" aria-label="Mais opções">${icon('more-vert')}</button>
    </header>
    <div class="np-body">
      <div class="np-main">
        <div class="np-art-wrap"><div class="np-art">${art(t)}</div></div>
        <div class="stack">
          <div class="np-info">
            <div class="meta"><h2>${t.titulo}</h2><p>${t.artista}</p></div>
            <button class="icon-btn ${t.favorita ? 'fav-on' : ''}" data-a="fav" type="button" aria-label="Favoritar">${icon(t.favorita ? 'favorite-fill' : 'favorite')}</button>
          </div>
          <div class="np-seek">
            <input class="range" type="range" min="0" max="1000" value="0" step="1" data-seek aria-label="Posição">
            <div class="times"><span data-cur>0:00</span><button type="button" data-a="remaining" data-dur class="tabular">0:00</button></div>
          </div>
          <div class="np-controls">
            <button class="icon-btn" data-a="shuffle" type="button" aria-label="Aleatório" aria-pressed="${player.shuffle}">${icon('shuffle')}</button>
            <button class="icon-btn lg" data-a="prev" type="button" aria-label="Anterior">${icon('skip-previous-fill')}</button>
            <button class="play-btn" data-a="toggle" type="button" aria-label="Tocar/Pausar">${icon('play-arrow-fill')}</button>
            <button class="icon-btn lg" data-a="next" type="button" aria-label="Próxima">${icon('skip-next-fill')}</button>
            <button class="icon-btn" data-a="repeat" type="button" aria-label="Repetir" aria-pressed="${player.repeat !== 'off'}">${icon(player.repeat === 'one' ? 'repeat-one' : 'repeat')}</button>
          </div>
          <div class="np-extra">
            <div class="np-group">
              <button class="icon-btn" data-a="timer" type="button" aria-label="Tempo de oração">${icon('timer')}</button>
              <button class="autosave-chip ${state.settings.autoOffline ? 'is-active' : ''}" data-a="autosave" type="button" aria-pressed="${state.settings.autoOffline}" title="Salvar offline automaticamente tudo que tocar">${icon(state.settings.autoOffline ? 'offline-pin-fill' : 'offline-pin', 'sm')}<span>Offline</span><i class="knob" aria-hidden="true"></i></button>
              <span class="timer-pill" data-timer-pill hidden>${icon('self-improvement', 'xs')}<span data-timer></span></span>
            </div>
            <div class="np-tabs">
              <button class="icon-btn mob" data-a="lyrics" type="button" aria-label="Letra">${icon('lyrics')}</button>
              <button class="icon-btn" data-a="worship" type="button" aria-label="Modo Culto" title="Modo Culto">${icon('open-in-full')}</button>
              <button class="icon-btn mob" data-a="queue" type="button" aria-label="Fila">${icon('queue-music')}</button>
            </div>
            <div class="np-group">
              <button class="icon-btn" data-a="download" type="button" aria-label="Baixar MP3" title="Baixar MP3">${icon('download')}</button>
              <button class="icon-btn" data-a="share" type="button" aria-label="Compartilhar letra" ${raw(t.tem_letra ? '' : 'disabled style="opacity:.35"')}>${icon('share')}</button>
            </div>
          </div>
        </div>
      </div>
      <aside class="np-side">
        <div class="seg" role="tablist">
          <button type="button" role="tab" data-a="side" data-tab="lyrics" aria-selected="${sideTab === 'lyrics'}">Letra</button>
          <button type="button" role="tab" data-a="side" data-tab="queue" aria-selected="${sideTab === 'queue'}">A seguir</button>
        </div>
        <div class="np-panel-body" data-side-body></div>
      </aside>
    </div>`);
  applyAmbient(t);
  updateState();
  updateTime();
  updateTimer();
  if (matchMedia('(min-width: 960px)').matches) fillPanel(np.querySelector('[data-side-body]'), sideTab);
  if (npPanel) openPanel(npPanel);
}

function bindNp() {
  on(np, 'click', '[data-a]', (e, el) => {
    const a = el.dataset.a;
    if (a === 'close') closeNowPlaying();
    else if (a === 'more') trackMenu(player.currentId);
    else if (a === 'lyrics' || a === 'queue') openPanel(a);
    else if (a === 'panel-close') closePanel();
    else if (a === 'side') { sideTab = el.dataset.tab; np.querySelectorAll('[data-a="side"]').forEach((b) => b.setAttribute('aria-selected', b === el)); fillPanel(np.querySelector('[data-side-body]'), sideTab); }
    else if (a === 'remaining') { showRemaining = !showRemaining; updateTime(); }
    else if (a === 'share') import('../features/share-card.js').then((m) => m.openShareCard(player.currentId));
    else common(a, el);
  });
  bindSeek(np);
  // Arrastar para baixo fecha (celular).
  let y0 = null;
  np.addEventListener('touchstart', (e) => { if (!e.target.closest('input, .np-panel, .np-side, [data-drag]')) y0 = e.touches[0].clientY; }, { passive: true });
  np.addEventListener('touchend', (e) => { if (y0 != null && e.changedTouches[0].clientY - y0 > 110) closeNowPlaying(); y0 = null; });
}

function openPanel(kind) {
  if (!np) return;
  npPanel = kind;
  np.querySelector('.np-panel')?.remove();
  const p = document.createElement('div');
  p.className = 'np-panel';
  p.innerHTML = String(html`
    <div class="np-panel-head">
      <h3>${kind === 'lyrics' ? 'Letra' : 'A seguir'}</h3>
      ${kind === 'lyrics' ? html`<button class="icon-btn sm" data-a="worship" type="button" title="Modo Culto">${icon('open-in-full', 'sm')}</button>` : ''}
      <button class="icon-btn" data-a="panel-close" type="button" aria-label="Fechar">${icon('close')}</button>
    </div>
    <div class="np-panel-body"></div>`);
  np.append(p);
  fillPanel(p.querySelector('.np-panel-body'), kind);
}

function closePanel() {
  npPanel = null;
  np?.querySelector('.np-panel')?.remove();
}

async function fillPanel(body, kind) {
  if (!body) return;
  const t = player.current;
  if (kind === 'queue') {
    body.innerHTML = String(queueHtml());
    const list = body.querySelector('[data-queue]');
    if (list) {
      sortable(list, (from, to) => {
        const base = player.index + 1;
        player.move(base + from, base + to);
      });
      on(list, 'click', '[data-qi]', (e, el) => {
        const i = Number(el.dataset.qi);
        if (e.target.closest('[data-rm]')) player.removeAt(i);
        else if (!e.target.closest('[data-drag]')) player.jumpTo(i);
      });
    }
    return;
  }
  body.innerHTML = '<div class="skeleton" style="height:22px;margin:8px 0"></div>'.repeat(6);
  try {
    const text = await getLyrics(t.id);
    if (player.currentId !== t.id) return;
    body.innerHTML = text
      ? String(html`<div class="lyrics">${lyricsHtml(text)}</div>`)
      : String(html`<div class="lyrics-empty">${icon('lyrics', 'xl')}<p>Esta música ainda não tem letra.</p>${t.pode_editar ? html`<button class="btn btn-sm" data-a="edit-lyrics" type="button">${icon('edit')}Adicionar letra</button>` : ''}</div>`);
    body.querySelector('[data-a="edit-lyrics"]')?.addEventListener('click', () => import('./actions.js').then((m) => m.editTrack(t.id)));
  } catch {
    body.innerHTML = String(html`<div class="lyrics-empty">${icon('wifi-off', 'xl')}<p>Não foi possível carregar a letra.</p></div>`);
  }
}

function queueHtml() {
  const cur = player.current;
  const up = player.queue.slice(player.index + 1, player.index + 151);
  return html`
    ${cur ? html`<p class="muted" style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin:6px 0 8px">Tocando agora</p>
      <div class="track is-current ${player.playing ? '' : 'is-paused'}" style="cursor:default">${raw(`<div style="position:relative">${art(cur)}<span class="eq"><i></i><i></i><i></i></span></div>`)}<div class="meta"><b class="t">${cur.titulo}</b><span class="a"><span>${cur.artista}</span></span></div><span></span></div>` : ''}
    <div class="row" style="justify-content:space-between;margin:18px 0 8px">
      <p class="muted" style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">A seguir • ${player.context?.label || ''}</p>
      ${player.shuffle ? html`<span class="pill">${icon('shuffle', 'xs')} aleatório</span>` : ''}
    </div>
    ${up.length ? html`<div class="track-list" data-queue>${up.map((id, k) => {
      const t = track(id);
      if (!t) return '';
      return html`<div class="track" data-index="${k}" data-qi="${player.index + 1 + k}">
        ${art(t)}
        <div class="meta"><b class="t">${t.titulo}</b><span class="a"><span>${t.artista}</span>${state.cached.has(t.id) ? icon('offline-pin-fill', 'ok') : ''}</span></div>
        <div class="end"><button class="icon-btn sm" data-rm type="button" aria-label="Remover da fila">${icon('close', 'sm')}</button><span class="icon-btn sm" data-drag aria-label="Arrastar" style="cursor:grab;touch-action:none">${icon('drag-indicator', 'sm')}</span></div>
      </div>`;
    })}</div>` : html`<div class="empty" style="padding:30px">${icon('queue-music')}<p>Fim da fila. ${player.repeat === 'all' ? 'A lista recomeçará.' : ''}</p></div>`}`;
}

/* ======================================================================= */
/* Atualizações                                                            */
/* ======================================================================= */
function scope() { return [bar, np].filter(Boolean); }

function updateState() {
  const playing = player.playing || (player.loading && player.wantsPlay);
  for (const root of scope()) {
    root.querySelectorAll('[data-a="toggle"]').forEach((b) => {
      const big = b.classList.contains('play-btn') || b.closest('.pb-controls');
      b.innerHTML = String(icon(playing ? 'pause-fill' : 'play-arrow-fill', big && b.closest('.pb-controls') ? 'lg' : ''));
      b.setAttribute('aria-label', playing ? 'Pausar' : 'Tocar');
    });
    root.querySelectorAll('[data-a="shuffle"]').forEach((b) => b.setAttribute('aria-pressed', player.shuffle));
    root.querySelectorAll('[data-a="repeat"]').forEach((b) => {
      b.setAttribute('aria-pressed', player.repeat !== 'off');
      b.innerHTML = String(icon(player.repeat === 'one' ? 'repeat-one' : 'repeat', b.closest('.pb-center') ? 'sm' : ''));
    });
  }
  bar.classList.toggle('is-loading', player.loading && player.wantsPlay);
  np?.classList.toggle('is-paused', !playing);
  document.querySelectorAll('.track.is-current').forEach((el) => el.classList.toggle('is-paused', !player.playing));
}

function updateTime() {
  if (seeking) return;
  const cur = player.time, dur = player.duration;
  const pct = dur > 0 ? cur / dur : 0;
  bar.querySelector('.pb-line i')?.style.setProperty('--p', pct.toFixed(4));
  for (const root of scope()) {
    root.querySelectorAll('[data-seek]').forEach((r) => { r.value = Math.round(pct * 1000); r.style.setProperty('--p', (pct * 100).toFixed(2)); });
    root.querySelectorAll('[data-cur]').forEach((s) => { s.textContent = fmtTime(cur); });
    root.querySelectorAll('[data-dur]').forEach((s) => { s.textContent = showRemaining && s.dataset.a === 'remaining' ? `-${fmtTime(Math.max(0, dur - cur))}` : fmtTime(dur); });
  }
}

function updateTimer() {
  const active = timer.active;
  const label = timer.label;
  bar.querySelectorAll('[data-timer]').forEach((s) => { s.textContent = active ? ` • ${label}` : ''; });
  bar.querySelectorAll('[data-a="timer"]').forEach((b) => b.classList.toggle('is-on', active));
  if (np) {
    const pill = np.querySelector('[data-timer-pill]');
    if (pill) { pill.hidden = !active; pill.querySelector('[data-timer]').textContent = label; }
    np.querySelector('[data-a="timer"]')?.classList.toggle('is-on', active);
  }
}

function applyAmbient(t) {
  if (!t) return;
  const p = trackPalette(t);
  const root = document.documentElement.style;
  root.setProperty('--amb1-h', p.h1);
  root.setProperty('--amb2-h', p.h2);
  root.setProperty('--track-h', p.h1);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = `hsl(${p.h1} 40% 12%)`;
}

function bindSeek(root) {
  on(root, 'input', '[data-seek]', (e, r) => {
    seeking = true;
    const dur = player.duration;
    const v = Number(r.value) / 1000;
    r.style.setProperty('--p', (v * 100).toFixed(2));
    root.querySelectorAll('[data-cur]').forEach((s) => { s.textContent = fmtTime(v * dur); });
  });
  on(root, 'change', '[data-seek]', (e, r) => {
    seeking = false;
    player.seek((Number(r.value) / 1000) * player.duration);
  });
}

function common(a, el) {
  if (a === 'toggle') { haptic(); player.toggle(); }
  else if (a === 'next') { haptic(); player.next(); }
  else if (a === 'prev') { haptic(); player.prev(); }
  else if (a === 'shuffle') { player.setShuffle(); toast(player.shuffle ? 'Aleatório inteligente ativado (evita repetir o mesmo artista).' : 'Aleatório desativado.'); }
  else if (a === 'repeat') { const r = player.cycleRepeat(); toast(r === 'off' ? 'Repetição desativada.' : r === 'all' ? 'Repetindo a fila.' : 'Repetindo esta música.'); }
  else if (a === 'fav') toggleFavorite(player.currentId);
  else if (a === 'timer') timerSheet();
  else if (a === 'worship') import('../features/worship.js').then((m) => m.openWorship(player.currentId));
  else if (a === 'open') openNowPlaying();
  else if (a === 'queue') openNowPlaying('queue');
  else if (a === 'mute') { player.setVolume(player.volume > 0 ? 0 : 1); renderBar(); }
  else if (a === 'autosave') toggleAutoOffline();
  else if (a === 'download') downloadCurrent();
}

/* Salvar offline automaticamente: cada música que começar a tocar fica guardada no aparelho. */
function autoSave(t = player.current) {
  if (!state.settings.autoOffline || !t || state.pinned?.has(t.id)) return;
  import('../features/offline.js').then((m) => m.pin(t.id, null, { silent: true })).catch(() => {});
}
function toggleAutoOffline() {
  const on = !state.settings.autoOffline;
  haptic(on ? [10, 40, 10] : 10);
  setSettings({ autoOffline: on });
  scope().forEach((root) => root.querySelectorAll('[data-a="autosave"]').forEach((b) => {
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on);
    const i = b.querySelector('use');
    if (i) i.setAttribute('href', `#i-${on ? 'offline-pin-fill' : 'offline-pin'}`);
  }));
  if (on) {
    toast('Salvar offline ligado: as músicas que tocarem ficam no aparelho para ouvir sem internet.', 'success');
    autoSave();
  } else toast('Salvar offline desligado. As músicas já salvas continuam disponíveis.');
}
function downloadCurrent() {
  haptic();
  downloadTrack(player.current);
}

/** Sheet de escolha do tempo de oração. */
export function timerSheet() {
  const presets = [15, 30, 45, 60, 90, 120];
  const body = html`
    <p class="text-2" style="margin-bottom:16px">O tempo conta enquanto a música toca. No final, o volume abaixa suavemente${isIOS ? '' : ` em ${state.settings.prayerFade} s`} e a música pausa.</p>
    ${timer.active ? html`<div class="card center" style="margin-bottom:16px"><small class="muted">Restante</small><div style="font-family:var(--display);font-size:42px" data-live>${timer.label}</div>
      <div class="row" style="justify-content:center;margin-top:8px"><button class="btn btn-sm" data-add="15" type="button">+15 min</button><button class="btn btn-sm" data-add="30" type="button">+30 min</button><button class="btn btn-sm btn-danger" data-cancel type="button">Desativar</button></div></div>` : ''}
    <div class="chips" style="flex-wrap:wrap;margin:0;padding:0">${presets.map((m) => html`<button class="chip" data-min="${m}" type="button">${m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}` : `${m} min`}</button>`)}</div>
    <form class="row mt-2" data-custom><input class="input" type="number" min="1" max="720" placeholder="Minutos personalizados" name="m" style="max-width:220px"><button class="btn" type="submit">Iniciar</button></form>`;
  sheet({
    title: 'Tempo de Oração',
    body: String(body),
    onOpen: (d, close) => {
      const stop = listen('timer', () => { const l = d.querySelector('[data-live]'); if (l) l.textContent = timer.label; });
      d.addEventListener('close', stop);
      d.addEventListener('click', (e) => {
        const b = e.target.closest('[data-min],[data-add],[data-cancel]');
        if (!b) return;
        if (b.dataset.min) timer.start(Number(b.dataset.min));
        else if (b.dataset.add) timer.addMinutes(Number(b.dataset.add));
        else timer.cancel();
        close();
      });
      d.querySelector('[data-custom]').addEventListener('submit', (e) => {
        e.preventDefault();
        const m = Number(e.target.m.value);
        if (m > 0) { timer.start(Math.min(720, m)); close(); }
      });
    },
  });
}

/* ======================================================================= */
on(bar, 'click', '[data-a]', (e, el) => { e.stopPropagation(); common(el.dataset.a, el); });
on(bar, 'keydown', '[data-a="open"]', (e) => { if (e.key === 'Enter') openNowPlaying(); });
on(bar, 'input', '[data-vol]', (e, r) => { player.setVolume(Number(r.value) / 100); r.style.setProperty('--p', r.value); });
bindSeek(bar);
// Deslizar o mini player para cima abre a tela cheia.
let by0 = null;
bar.addEventListener('touchstart', (e) => { by0 = e.touches[0].clientY; }, { passive: true });
bar.addEventListener('touchend', (e) => { if (by0 != null && by0 - e.changedTouches[0].clientY > 40) openNowPlaying(); by0 = null; });

listen('player:track', (t) => {
  autoSave(t);
  renderBar();
  applyAmbient(t);
  if (np) renderNp();
  document.title = `${t.titulo} • ${t.artista}`;
});
listen('player:state', updateState);
listen('player:time', updateTime);
listen('player:seek', updateTime);
listen('timer', updateTimer);
listen('player:queue', () => {
  if (!np) return;
  if (npPanel === 'queue') fillPanel(np.querySelector('.np-panel .np-panel-body'), 'queue');
  if (sideTab === 'queue' && matchMedia('(min-width: 960px)').matches) fillPanel(np.querySelector('[data-side-body]'), 'queue');
});
listen('track', (id) => { if (id === player.currentId) { renderBar(); if (np) renderNp(); } });
listen('player:volume', (v) => { const r = bar.querySelector('[data-vol]'); if (r && document.activeElement !== r) { r.value = Math.round(v * 100); r.style.setProperty('--p', r.value); } });

export function initPlayerUI() { renderBar(); }
export const isNowPlayingOpen = () => overlayOpen('np');
export { setSettings };
