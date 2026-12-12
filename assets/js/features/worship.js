/**
 * Modo Culto: letra em tela cheia para projetar/cantar junto.
 * Rolagem inteligente proporcional ao progresso da música (descontando a introdução e o
 * final silenciosos detectados no servidor), tela sempre acesa (Wake Lock) e controles discretos.
 */
import { html, icon, on } from '../lib/dom.js';
import { state, track, listen, setSettings } from '../lib/store.js';
import { player } from '../player/player.js';
import { getLyrics, lyricsHtml } from './lyrics.js';
import { pushOverlay, popOverlay } from '../ui/overlay.js';
import { clamp } from '../lib/util.js';

let el = null;
let auto = true;
let userScrollUntil = 0;
let wakeLock = null;
let idleTimer = null;
let unsub = [];
let shownId = null;

export async function openWorship(id = player.currentId) {
  id = Number(id || player.currentId);
  if (!id) return;
  // Abrir o Modo Culto de outra música começa a tocá-la.
  if (id !== player.currentId) player.playTrack(id);
  if (!el) {
    el = document.createElement('section');
    el.className = 'worship';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Modo Culto');
    document.body.append(el);
    document.documentElement.style.overflow = 'hidden';
    pushOverlay('worship', close);
    bind();
    requestWake();
    unsub = [
      listen('player:track', (t) => render(t.id)),
      listen('player:time', follow),
      listen('player:state', syncPlay),
    ];
    if (document.fullscreenEnabled && matchMedia('(min-width: 960px)').matches) el.requestFullscreen?.().catch(() => {});
  }
  render(id);
}

function close() {
  if (!el) return;
  unsub.forEach((u) => u());
  el.remove();
  el = null;
  shownId = null;
  document.documentElement.style.overflow = '';
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

async function render(id) {
  const t = track(id);
  if (!el || !t || shownId === id) return;
  shownId = id;
  el.innerHTML = String(html`
    <header class="worship-head">
      <button class="icon-btn" data-w="close" type="button" aria-label="Fechar">${icon('close')}</button>
      <div class="meta"><b>${t.titulo}</b><small>${t.artista} • Modo Culto</small></div>
      <button class="icon-btn" data-w="smaller" type="button" aria-label="Diminuir letra">${icon('text-decrease')}</button>
      <button class="icon-btn" data-w="bigger" type="button" aria-label="Aumentar letra">${icon('text-increase')}</button>
      <button class="icon-btn" data-w="share" type="button" aria-label="Compartilhar trecho">${icon('share')}</button>
    </header>
    <div class="worship-body"><div class="lyrics" style="--size:${state.settings.worshipSize}px"><div class="skeleton" style="height:40px;margin:16px auto;width:70%"></div></div></div>
    <footer class="worship-foot">
      <button class="chip ${auto ? 'is-active' : ''}" data-w="auto" type="button">${icon('swap-vert')} Rolagem automática</button>
      <button class="icon-btn lg" data-w="prev" type="button" aria-label="Anterior">${icon('skip-previous-fill')}</button>
      <button class="play-btn sm" data-w="toggle" type="button" aria-label="Tocar/Pausar">${icon(player.playing ? 'pause-fill' : 'play-arrow-fill')}</button>
      <button class="icon-btn lg" data-w="next" type="button" aria-label="Próxima">${icon('skip-next-fill')}</button>
    </footer>
    <div class="worship-progress"><i></i></div>`);
  wake();
  try {
    const text = await getLyrics(id);
    if (shownId !== id || !el) return;
    el.querySelector('.lyrics').innerHTML = text
      ? String(lyricsHtml(text))
      : String(html`<p style="opacity:.6;font-size:.7em">Esta música ainda não tem letra cadastrada.</p><p style="margin-top:.6em">${t.titulo}</p>`);
    el.querySelector('.worship-body').scrollTop = 0;
  } catch {
    if (el) el.querySelector('.lyrics').innerHTML = '<p style="opacity:.6">Não foi possível carregar a letra.</p>';
  }
}

function bind() {
  on(el, 'click', '[data-w]', (e, b) => {
    const a = b.dataset.w;
    if (a === 'close') popOverlay('worship');
    else if (a === 'toggle') player.toggle();
    else if (a === 'next') player.next();
    else if (a === 'prev') player.prev();
    else if (a === 'auto') { auto = !auto; userScrollUntil = 0; b.classList.toggle('is-active', auto); }
    else if (a === 'bigger' || a === 'smaller') {
      const size = clamp(state.settings.worshipSize + (a === 'bigger' ? 4 : -4), 18, 80);
      setSettings({ worshipSize: size });
      el.querySelector('.lyrics')?.style.setProperty('--size', `${size}px`);
    } else if (a === 'share') import('./share-card.js').then((m) => m.openShareCard(player.currentId));
  });
  const body = () => el?.querySelector('.worship-body');
  // Rolagem manual pausa a automática por alguns segundos.
  el.addEventListener('wheel', () => { userScrollUntil = Date.now() + 6000; }, { passive: true });
  el.addEventListener('touchmove', () => { userScrollUntil = Date.now() + 6000; }, { passive: true });
  el.addEventListener('pointermove', wake);
  el.addEventListener('touchstart', wake, { passive: true });
  el.addEventListener('keydown', (e) => {
    const b = body();
    if (!b) return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') { b.scrollBy({ top: b.clientHeight * 0.4, behavior: 'smooth' }); userScrollUntil = Date.now() + 6000; }
    if (e.key === 'ArrowUp' || e.key === 'PageUp') { b.scrollBy({ top: -b.clientHeight * 0.4, behavior: 'smooth' }); userScrollUntil = Date.now() + 6000; }
  });
}

function follow() {
  if (!el) return;
  const t = player.current;
  const dur = player.duration;
  const prog = el.querySelector('.worship-progress i');
  if (prog && dur) prog.style.setProperty('--p', (player.time / dur).toFixed(4));
  if (!auto || Date.now() < userScrollUntil || !t || !dur) return;
  const body = el.querySelector('.worship-body');
  if (!body) return;
  // Janela "cantada": do fim da introdução até o início do final silencioso (com folgas).
  const start = (t.intro_end || 0) + Math.min(12, dur * 0.06);
  const end = (t.outro_start && t.outro_start > dur * 0.5 ? t.outro_start : dur) - Math.min(10, dur * 0.05);
  const pct = clamp((player.time - start) / Math.max(1, end - start), 0, 1);
  const target = pct * (body.scrollHeight - body.clientHeight);
  const delta = target - body.scrollTop;
  if (Math.abs(delta) > 2) body.scrollTop += delta * 0.25; // aproximação suave
}

function syncPlay() {
  const b = el?.querySelector('[data-w="toggle"]');
  if (b) b.innerHTML = String(icon(player.playing ? 'pause-fill' : 'play-arrow-fill'));
}

function wake() {
  if (!el) return;
  el.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => el?.classList.add('idle'), 3500);
}

async function requestWake() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
    document.addEventListener('visibilitychange', async () => {
      if (el && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
    });
  } catch { /* sem suporte */ }
}
