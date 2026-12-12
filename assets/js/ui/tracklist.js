// Lista de faixas reutilizável: tocar, menu, favoritos e seleção múltipla (toque longo).
import { html, icon, raw, on, $ } from '../lib/dom.js';
import { state, track } from '../lib/store.js';
import { art, fmtTime, haptic, plural } from '../lib/util.js';
import { player } from '../player/player.js';
import { trackMenu, addToPlaylist, removeFromPlaylist } from './actions.js';
import { pin } from '../features/offline.js';

export function trackRow(t, { showCat = true } = {}) {
  const cur = player.currentId === t.id;
  return html`<div class="track ${cur ? 'is-current' : ''} ${cur && !player.playing ? 'is-paused' : ''}" data-id="${t.id}" role="button" tabindex="0">
    <span class="check">${icon('check')}</span>
    <div style="position:relative;border-radius:8px;overflow:hidden">${art(t)}<span class="eq"><i></i><i></i><i></i></span></div>
    <div class="meta"><b class="t">${t.titulo}</b><span class="a">${t.favorita ? icon('favorite-fill', 'fav') : ''}${state.pinned?.has(t.id) ? icon('offline-pin-fill', 'ok') : ''}${t.tem_letra ? html`<span class="lyr-ico" title="Tem letra" aria-label="Tem letra">${icon('lyrics', 'lyr')}</span>` : ''}${t.visibilidade === 0 ? html`<span class="pill warn" style="padding:0 6px;font-size:10.5px">pendente</span>` : ''}<span>${t.artista}</span></span></div>
    ${showCat ? html`<span class="cat-col">${t.categoria}</span>` : ''}
    <div class="end"><span class="dur">${t.duracao ? fmtTime(t.duracao) : ''}</span><button class="icon-btn sm" data-more type="button" aria-label="Mais opções">${icon('more-vert', 'sm')}</button></div>
  </div>`;
}

export function trackListHtml(ids, opts = {}) {
  const rows = ids.map((id) => track(id)).filter(Boolean);
  if (!rows.length) return opts.empty || '';
  return html`<div class="track-list" data-tracklist>${rows.map((t) => trackRow(t, opts))}</div>`;
}

/**
 * Liga os eventos de uma lista.
 * getIds(): ids na ordem exibida (vira a fila ao tocar); context: { type, id, label }.
 */
export function bindTrackList(root, getIds, contextArg, { playlistId = null } = {}) {
  const ctx = () => (typeof contextArg === 'function' ? contextArg() : contextArg);
  let selecting = false;
  const selected = new Set();
  let bar = null;
  let pressTimer = null, pressed = false;

  const list = () => root.querySelector('[data-tracklist]');
  const updateBar = () => {
    if (!selecting) { bar?.remove(); bar = null; list()?.classList.remove('selecting'); return; }
    list()?.classList.add('selecting');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'selection-bar';
      document.body.append(bar);
      on(bar, 'click', '[data-s]', (e, b) => act(b.dataset.s));
    }
    bar.innerHTML = String(html`<span>${plural(selected.size, 'selecionada', 'selecionadas')}</span>
      <button class="icon-btn sm" data-s="play" type="button" title="Tocar">${icon('play-arrow', 'sm')}</button>
      <button class="icon-btn sm" data-s="next" type="button" title="Tocar a seguir">${icon('queue-play-next', 'sm')}</button>
      <button class="icon-btn sm" data-s="playlist" type="button" title="Adicionar à playlist">${icon('playlist-add', 'sm')}</button>
      <button class="icon-btn sm" data-s="offline" type="button" title="Salvar offline">${icon('download', 'sm')}</button>
      ${playlistId && /^\d+$/.test(String(playlistId)) ? html`<button class="icon-btn sm" data-s="remove" type="button" title="Remover da playlist">${icon('playlist-remove', 'sm')}</button>` : ''}
      <button class="icon-btn sm" data-s="all" type="button" title="Selecionar todas">${icon('check-circle', 'sm')}</button>
      <button class="icon-btn sm" data-s="cancel" type="button" title="Cancelar">${icon('close', 'sm')}</button>`);
  };
  const ordered = () => getIds().filter((id) => selected.has(id));
  const act = (a) => {
    const ids = ordered();
    if (a === 'cancel') return exit();
    if (a === 'all') { getIds().forEach((id) => selected.add(id)); root.querySelectorAll('.track').forEach((r) => r.classList.add('is-selected')); return updateBar(); }
    if (!ids.length) return;
    if (a === 'play') player.playList(ids, 0, { ...ctx(), label: `${ctx().label} (seleção)` });
    else if (a === 'next') player.playNext(ids);
    else if (a === 'playlist') addToPlaylist(ids);
    else if (a === 'offline') pin(ids);
    else if (a === 'remove') removeFromPlaylist(playlistId, ids);
    exit();
  };
  const exit = () => {
    selecting = false;
    selected.clear();
    root.querySelectorAll('.track.is-selected').forEach((r) => r.classList.remove('is-selected'));
    updateBar();
  };
  const toggleSel = (row) => {
    const id = Number(row.dataset.id);
    selected.has(id) ? selected.delete(id) : selected.add(id);
    row.classList.toggle('is-selected', selected.has(id));
    if (!selected.size) exit(); else updateBar();
  };

  const offs = [
    on(root, 'click', '.track', (e, row) => {
      if (pressed) { pressed = false; return; }
      const id = Number(row.dataset.id);
      if (e.target.closest('[data-more]')) return trackMenu(id, { playlistId });
      if (selecting) return toggleSel(row);
      if (player.currentId === id) {
        const c = ctx() || {};
        const same = player.context && player.context.type === c.type && String(player.context.id ?? '') === String(c.id ?? '');
        if (same) return player.toggle();
        // Mesma música, outra lista: adota esta lista como fila sem reiniciar a música.
        player.adoptList(getIds(), c);
        if (!player.playing) player.play();
        return;
      }
      haptic();
      player.playTrack(id, getIds(), ctx());
    }),
    on(root, 'keydown', '.track', (e, row) => { if (e.key === 'Enter') row.click(); }),
    on(root, 'contextmenu', '.track', (e, row) => { e.preventDefault(); trackMenu(Number(row.dataset.id), { playlistId }); }),
    on(root, 'pointerdown', '.track', (e, row) => {
      if (e.target.closest('[data-more]') || e.pointerType === 'mouse') return;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => {
        pressed = true;
        haptic(20);
        if (!selecting) { selecting = true; }
        toggleSel(row);
      }, 480);
    }),
  ];
  const cancelPress = () => clearTimeout(pressTimer);
  root.addEventListener('pointerup', cancelPress);
  root.addEventListener('pointercancel', cancelPress);
  root.addEventListener('pointermove', (e) => { if (Math.abs(e.movementY) > 3 || Math.abs(e.movementX) > 3) cancelPress(); });

  return () => { offs.forEach((f) => f()); exit(); };
}

export function skeletonList(n = 8) {
  return raw('<div class="skeleton sk-track"></div>'.repeat(n));
}

export { $ };
