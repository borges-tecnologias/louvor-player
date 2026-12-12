import { html, icon, raw, on } from '../lib/dom.js';
import { state, allTracks, track, listen } from '../lib/store.js';
import { mosaic, plural, matchScore, norm, debounce, local } from '../lib/util.js';
import { trackListHtml, bindTrackList } from '../ui/tracklist.js';
import { createPlaylist } from '../ui/actions.js';
import { promptDialog, sheet, confirmDialog, toast } from '../ui/feedback.js';
import { player } from '../player/player.js';

const SORTS = {
  title: { label: 'Título (A–Z)', fn: (a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR') },
  artist: { label: 'Artista', fn: (a, b) => a.artista.localeCompare(b.artista, 'pt-BR') || a.titulo.localeCompare(b.titulo, 'pt-BR') },
  recent: { label: 'Recentes', fn: (a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)) },
  plays: { label: 'Mais tocadas', fn: (a, b) => (b.play_count || 0) - (a.play_count || 0) },
  duration: { label: 'Duração', fn: (a, b) => (a.duracao || 0) - (b.duracao || 0) },
};

export function addMenu() {
  sheet({
    title: 'Adicionar',
    body: String(html`<div class="menu-list">
      <button class="menu-item" data-m="upload" type="button">${icon('cloud-upload')}<span>Enviar músicas do aparelho</span></button>
      <button class="menu-item" data-m="yt" type="button">${icon('smart-display')}<span>Importar do YouTube</span></button>
      <button class="menu-item" data-m="pl" type="button">${icon('playlist-add')}<span>Nova playlist</span></button>
    </div>`),
    onOpen: (d, close) => d.addEventListener('click', async (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (!m) return;
      close();
      if (m === 'upload') import('../features/importer.js').then((x) => x.openUpload());
      else if (m === 'yt') import('../features/importer.js').then((x) => x.openYouTube());
      else if (m === 'pl') { const n = await promptDialog({ title: 'Nova playlist', label: 'Nome', placeholder: 'Ex.: Culto de domingo', ok: 'Criar' }); if (n) { const id = await createPlaylist(n); if (id) location.hash = `#/playlist/${id}`; } }
    }),
  });
}

/* Ouvir offline: salva no aparelho todas as músicas exibidas (a biblioteca inteira em "Todas"). */
function offlineBtn(ids) {
  const total = ids.length;
  const saved = ids.filter((id) => state.pinned?.has(id)).length;
  const all = total > 0 && saved === total;
  return html`<button class="icon-btn offline-all ${all ? 'is-on' : ''}" data-a="offline-all" type="button" ${total ? '' : 'disabled'}
    title="${all ? 'Todas salvas offline (toque para remover)' : saved ? `${saved} de ${total} salvas offline — toque para salvar o resto` : 'Ouvir offline: salvar todas no aparelho'}"
    aria-label="Ouvir offline">${icon(all ? 'offline-pin-fill' : 'download-for-offline')}<span class="prog" data-prog></span></button>`;
}
async function offlineAll(ids) {
  const off = await import('../features/offline.js');
  const missing = ids.filter((id) => !state.pinned?.has(id));
  if (!missing.length) {
    if (await confirmDialog(`Remover ${plural(ids.length, 'música salva', 'músicas salvas')} do aparelho? Elas continuam na biblioteca e voltam a tocar pela internet.`, { title: 'Remover do offline', ok: 'Remover', danger: true })) {
      await off.unpin(ids);
      toast('Músicas removidas do aparelho.', 'success');
    }
    return;
  }
  // Estimativa: MP3 192 kbps ≈ 24 KB por segundo.
  const bytes = missing.reduce((s, id) => s + (Number(track(id)?.duracao) || 240) * 24000, 0);
  const mb = Math.round(bytes / 1048576);
  let room = '';
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota) {
      const free = est.quota - (est.usage || 0);
      room = free < bytes ? `\n\nAtenção: o navegador informa só ${Math.round(free / 1048576)} MB livres para o app.` : '';
    }
  } catch { /* ignore */ }
  if (!(await confirmDialog(`Salvar ${plural(missing.length, 'música', 'músicas')} no aparelho para ouvir sem internet? Isso usa cerca de ${mb >= 1024 ? `${(mb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB` : `${mb} MB`}.${room}`, { title: 'Ouvir offline', ok: 'Salvar' }))) return;
  off.pin(missing);
}

export default {
  title: 'Biblioteca',
  render(root, { query }) {
    const prefs = local.get('library.view', { sort: 'title', filter: 'all' });
    let tab = query.get('tab') === 'playlists' ? 'playlists' : 'songs';
    let filter = query.get('filter') || prefs.filter;
    let sort = prefs.sort;
    let q = '';
    let ids = [];

    const compute = () => {
      let list = allTracks();
      if (filter === 'fav') list = list.filter((t) => t.favorita);
      else if (filter === 'mine') list = list.filter((t) => t.owner_id === state.user?.id);
      else if (filter === 'offline') list = list.filter((t) => state.pinned?.has(t.id));
      else if (filter.startsWith('cat:')) list = list.filter((t) => String(t.categoria_id) === filter.slice(4) || t.categoria === filter.slice(4));
      if (q) {
        list = list.map((t) => [t, matchScore(q, t)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([t]) => t);
      } else list = [...list].sort(SORTS[sort].fn);
      ids = list.map((t) => t.id);
    };

    const letters = () => {
      if (q || !['title', 'artist'].includes(sort)) return '';
      const seen = new Set();
      for (const id of ids) {
        const t = track(id);
        const l = norm(sort === 'title' ? t.titulo : t.artista).charAt(0).toUpperCase();
        if (l) seen.add(/[A-Z]/.test(l) ? l : '#');
      }
      return html`<div class="alpha-index">${[...seen].map((l) => html`<button type="button" data-letter="${l}">${l}</button>`)}</div>`;
    };

    const context = () => ({ type: 'library', id: filter, label: filter === 'fav' ? 'Favoritas' : filter.startsWith('cat:') ? (state.categories.find((c) => `cat:${c.id}` === filter)?.name || 'Categoria') : 'Biblioteca' });
    /** O player está tocando ESTA lista da Biblioteca (mesmo filtro)? */
    const isThis = () => {
      const c = player.context;
      return player.currentId != null && c?.type === 'library' && String(c.id ?? '') === String(filter);
    };
    const playBtn = () => {
      const on = isThis() && (player.playing || player.wantsPlay);
      return html`<button class="btn btn-sm btn-primary lib-play ${on ? 'is-playing' : ''}" data-a="play" type="button" ${raw(ids.length ? '' : 'disabled')} aria-label="${on ? 'Tocando — toque para pausar' : 'Tocar'}" title="${on ? 'Pausar' : isThis() ? 'Continuar' : 'Tocar'}">${on ? html`${icon('pause-fill')}Tocando` : html`${icon('play-arrow-fill')}Tocar`}</button>`;
    };
    const refreshPlayBtn = () => { const b = root.querySelector('.lib-play'); if (b) b.outerHTML = String(playBtn()); };

    const paintSongs = () => {
      compute();
      const body = root.querySelector('[data-body]');
      body.innerHTML = String(html`
        <div class="list-head">
          <div class="search-box grow" style="min-width:200px">${icon('search')}<input class="input" type="search" placeholder="Filtrar por título, artista..." value="${q}" data-q aria-label="Filtrar"></div>
          <select class="select" data-sort style="width:auto;min-height:48px;border-radius:999px" aria-label="Ordenar">${Object.entries(SORTS).map(([k, s]) => html`<option value="${k}" ${k === sort ? 'selected' : ''}>${s.label}</option>`)}</select>
        </div>
        <div class="chips" style="margin-bottom:14px">
          ${[['all', 'Todas'], ['fav', 'Favoritas'], ['mine', 'Enviadas por mim'], ['offline', 'Offline']].map(([k, l]) => html`<button class="chip ${filter === k ? 'is-active' : ''}" data-filter="${k}" type="button">${l}</button>`)}
          ${state.categories.filter((c) => c.track_count > 0).map((c) => html`<button class="chip ${filter === `cat:${c.id}` ? 'is-active' : ''}" data-filter="cat:${c.id}" type="button">${c.name}</button>`)}
        </div>
        <div class="row lib-actions" style="justify-content:space-between;margin-bottom:10px">
          <span class="muted lib-count" style="font-size:13px;font-weight:600">${plural(ids.length, 'música', 'músicas')}</span>
          <div class="row lib-buttons">
            ${offlineBtn(ids)}
            <button class="btn btn-sm" data-a="shuffle" type="button" ${ids.length ? '' : 'disabled'}>${icon('shuffle')}Aleatório</button>
            ${playBtn()}
          </div>
        </div>
        ${letters()}
        <div data-list>${trackListHtml(ids, { empty: html`<div class="empty">${icon(filter === 'offline' ? 'offline-pin' : 'search')}<h3>Nada por aqui</h3><p>${filter === 'offline' ? 'Toque em ⋮ numa música e escolha “Salvar para ouvir offline”.' : 'Tente outro filtro ou termo.'}</p></div>` })}</div>`);
      local.set('library.view', { sort, filter });
    };

    const paintPlaylists = () => {
      const body = root.querySelector('[data-body]');
      const own = state.playlists.filter((p) => !p.is_smart);
      const smart = state.playlists.filter((p) => p.is_smart);
      body.innerHTML = String(html`
        <div class="cat-grid" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:22px">
          <button class="tile" data-a="new-pl" type="button" style="text-align:left">
            <div class="art" style="display:grid;place-items:center;background:var(--surface-2)">${icon('add', 'xl')}</div>
            <div><b>Nova playlist</b><small>Organize seus louvores</small></div>
          </button>
          <a class="tile" href="#/favorites"><div class="art" style="--h1:340;--h2:10;display:grid;place-items:center">${icon('favorite-fill', 'xl')}</div><div><b>Favoritas</b><small>${plural(allTracks().filter((t) => t.favorita).length, 'música', 'músicas')}</small></div></a>
          ${smart.map((p) => html`<a class="tile" href="#/playlist/${p.id}"><div class="art" style="--h1:${p.id === 'most_played' ? 20 : 200};--h2:${p.id === 'most_played' ? 50 : 250};display:grid;place-items:center">${icon(p.id === 'most_played' ? 'local-fire-department' : 'auto-awesome', 'xl')}</div><div><b>${p.name}</b><small>Lista inteligente</small></div></a>`)}
          ${own.map((p) => html`<a class="tile" href="#/playlist/${p.id}">${mosaic((p.preview_ids || []).map(track))}<div><b>${p.name}</b><small>${plural(p.track_count, 'música', 'músicas')}</small></div></a>`)}
        </div>`);
    };

    root.innerHTML = String(html`
      <header class="page-head row" style="justify-content:space-between;flex-wrap:wrap">
        <h1>Biblioteca</h1>
        <div class="row">
          <div class="seg" role="tablist">
            <button type="button" role="tab" data-tab="songs" aria-selected="${tab === 'songs'}">Músicas</button>
            <button type="button" role="tab" data-tab="playlists" aria-selected="${tab === 'playlists'}">Playlists</button>
          </div>
          <button class="icon-btn" data-a="add" type="button" aria-label="Adicionar" title="Adicionar músicas ou playlist">${icon('add')}</button>
        </div>
      </header>
      <div data-body></div>`);

    const paint = () => (tab === 'songs' ? paintSongs() : paintPlaylists());
    paint();

    const unbindList = bindTrackList(root, () => ids, context);

    const filterList = debounce(() => {
      compute();
      const box = root.querySelector('[data-list]');
      if (box) box.innerHTML = String(trackListHtml(ids, { empty: html`<div class="empty">${icon('search')}<h3>Nenhum resultado</h3><p>Dica: a busca completa (inclusive nas letras) fica na aba Buscar.</p></div>` }));
      root.querySelector('.alpha-index')?.remove();
    }, 120);

    const offs = [
      unbindList,
      on(root, 'click', '[data-tab]', (e, b) => { tab = b.dataset.tab; root.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', x === b)); paint(); }),
      on(root, 'click', '[data-filter]', (e, b) => { filter = b.dataset.filter; paintSongs(); }),
      on(root, 'change', '[data-sort]', (e, s) => { sort = s.value; paintSongs(); }),
      on(root, 'input', '[data-q]', (e, i) => { q = i.value.trim(); filterList(); }),
      on(root, 'click', '[data-letter]', (e, b) => {
        const l = b.dataset.letter;
        const id = ids.find((x) => { const t = track(x); const c = norm(sort === 'title' ? t.titulo : t.artista).charAt(0).toUpperCase(); return l === '#' ? !/[A-Z]/.test(c) : c === l; });
        root.querySelector(`.track[data-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }),
      on(root, 'click', '[data-a]', async (e, b) => {
        const a = b.dataset.a;
        if (a === 'play') {
          // Esta lista já está tocando: pausa/continua. Senão, começa a tocar esta lista.
          if (isThis()) player.playing || player.wantsPlay ? player.pause('botão Tocando da biblioteca') : player.play();
          else player.playList(ids, 0, context(), { shuffle: false });
        }
        else if (a === 'shuffle') player.playList(ids, 0, context(), { shuffle: true });
        else if (a === 'offline-all') offlineAll(ids);
        else if (a === 'add') addMenu();
        else if (a === 'new-pl') { const n = await promptDialog({ title: 'Nova playlist', label: 'Nome', ok: 'Criar' }); if (n) { const id = await createPlaylist(n); if (id) location.hash = `#/playlist/${id}`; } }
      }),
      listen('library', () => { if (tab === 'songs' && !root.querySelector('[data-q]:focus')) paintSongs(); }),
      listen('player:state', refreshPlayBtn),
      listen('player:track', refreshPlayBtn),
      listen('playlists', () => { if (tab === 'playlists') paintPlaylists(); }),
      listen('offline', () => {
        if (tab !== 'songs') return;
        if (filter === 'offline') paintSongs();
        else { const b = root.querySelector('[data-a="offline-all"]'); if (b) b.outerHTML = String(offlineBtn(ids)); }
      }),
      listen('offline:progress', (d) => {
        const b = root.querySelector('[data-a="offline-all"]');
        if (b && d.total > 1) { b.classList.add('is-busy'); b.querySelector('[data-prog]').textContent = d.done < d.total ? `${d.done}/${d.total}` : ''; }
      }),
    ];
    return () => offs.forEach((f) => f());
  },
};
