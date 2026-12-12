// Playlist, lista inteligente, categoria, favoritas ou offline.
import { html, icon, raw, on } from '../lib/dom.js';
import { state, track, allTracks, listen } from '../lib/store.js';
import { mosaic, plural, fmtDuration, art } from '../lib/util.js';
import { api } from '../lib/api.js';
import { player } from '../player/player.js';
import { trackListHtml, bindTrackList, skeletonList } from '../ui/tracklist.js';
import { playlistTracks, refreshPlaylists } from '../ui/actions.js';
import { promptDialog, confirmDialog, toast, toastError, sheet } from '../ui/feedback.js';
import { pin, unpin } from '../features/offline.js';
import { sortable } from '../ui/sortable.js';
import { catHue } from './home.js';

export default {
  title: 'Coleção',
  render(root, { kind, id }) {
    let ids = [];
    let refreshTimer = null;
    let organizing = false;
    let meta = { kicker: '', name: '', editable: false, context: { type: kind, id, label: '' } };

    /** O player está com ESTA lista (playlist, categoria, favoritas...)? */
    const isThis = () => {
      const c = player.context;
      return player.currentId != null && !!c && c.type === meta.context.type && String(c.id ?? '') === String(meta.context.id ?? '');
    };
    const playBtn = (has) => {
      const on = isThis() && (player.playing || player.wantsPlay);
      return html`<button class="play-btn accent ${on ? 'is-playing' : ''}" data-a="play" type="button" aria-label="${on ? 'Pausar' : 'Tocar'}" title="${on ? 'Pausar' : isThis() ? 'Continuar' : 'Tocar'}" ${raw(has ? '' : 'disabled')}>${icon(on ? 'pause-fill' : 'play-arrow-fill')}</button>`;
    };
    const refreshPlayBtn = () => {
      const b = root.querySelector('.hero [data-a="play"]');
      if (b) b.outerHTML = String(playBtn(!b.disabled));
    };

    const resolveMeta = () => {
      if (kind === 'favorites') meta = { kicker: 'Coleção', name: 'Favoritas', context: { type: 'favorites', id: null, label: 'Favoritas' } };
      else if (kind === 'offline') meta = { kicker: 'No aparelho', name: 'Músicas offline', context: { type: 'offline', id: null, label: 'Offline' } };
      else if (kind === 'category') {
        const c = state.categories.find((x) => String(x.id) === String(id));
        meta = { kicker: 'Categoria', name: c?.name || 'Categoria', context: { type: 'category', id, label: c?.name || 'Categoria' } };
      } else {
        const p = state.playlists.find((x) => String(x.id) === String(id));
        meta = { kicker: p?.is_smart ? 'Lista inteligente' : 'Playlist', name: p?.name || 'Playlist', editable: !!p && !p.is_smart, context: { type: 'playlist', id, label: p?.name || 'Playlist' } };
      }
      return meta;
    };

    const load = async () => {
      if (kind === 'favorites') ids = allTracks().filter((t) => t.favorita).sort((a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR')).map((t) => t.id);
      else if (kind === 'offline') ids = allTracks().filter((t) => state.pinned?.has(t.id)).map((t) => t.id);
      else if (kind === 'category') ids = allTracks().filter((t) => String(t.categoria_id) === String(id)).map((t) => t.id);
      else ids = await playlistTracks(id, { force: navigator.onLine });
    };

    const hero = () => {
      const tracks = ids.map(track).filter(Boolean);
      const total = tracks.reduce((s, t) => s + (Number(t.duracao) || 0), 0);
      const offlineCount = tracks.filter((t) => state.pinned?.has(t.id)).length;
      const allOffline = tracks.length > 0 && offlineCount === tracks.length;
      const cover = kind === 'category'
        ? html`<div class="art stack" style="--h1:${catHue(meta.name)};--h2:${catHue(meta.name) + 40}"></div>`
        : kind === 'favorites' ? html`<div class="art stack" style="--h1:340;--h2:10;display:grid;place-items:center">${icon('favorite-fill', 'xl')}</div>`
          : mosaic(tracks);
      return html`
        <section class="hero">
          <div class="cover">${cover}</div>
          <div>
            <span class="kicker">${meta.kicker}</span>
            <h1>${meta.name}</h1>
            <p>${plural(tracks.length, 'música', 'músicas')}${total ? ` • ${fmtDuration(total)}` : ''}${offlineCount ? ` • ${offlineCount} offline` : ''}</p>
            <div class="hero-actions">
              ${playBtn(tracks.length > 0)}
              <button class="icon-btn lg" data-a="shuffle" type="button" title="Aleatório" aria-label="Aleatório">${icon('shuffle')}</button>
              ${kind !== 'offline' ? html`<button class="icon-btn lg ${allOffline ? 'is-on' : ''}" data-a="${allOffline ? 'unpin' : 'pin'}" type="button" title="${allOffline ? 'Remover do offline' : 'Salvar todas offline'}" aria-label="Offline">${icon(allOffline ? 'download-done' : 'download')}</button>` : ''}
              ${meta.editable ? html`<button class="icon-btn lg" data-a="more" type="button" aria-label="Mais opções">${icon('more-horiz')}</button>` : ''}
              ${kind === 'playlist' || kind === 'category' ? html`<button class="icon-btn lg" data-a="room" type="button" title="Orar juntos com esta lista" aria-label="Orar juntos">${icon('groups')}</button>` : ''}
            </div>
          </div>
        </section>`;
    };

    const paint = () => {
      resolveMeta();
      root.innerHTML = String(html`${hero()}
        ${organizing ? html`<div class="card row" style="margin-bottom:14px;padding:12px 16px">${icon('drag-indicator')}<span class="grow">Arraste para reordenar.</span><button class="btn btn-sm btn-primary" data-a="done" type="button">Concluir</button></div>` : ''}
        <div data-list>${organizing ? organizeHtml() : trackListHtml(ids, { empty: emptyHtml() })}</div>`);
      if (organizing) sortable(root.querySelector('[data-sort-list]'), move);
    };

    const emptyHtml = () => html`<div class="empty">${icon(kind === 'favorites' ? 'favorite' : kind === 'offline' ? 'offline-pin' : 'queue-music')}
      <h3>${kind === 'favorites' ? 'Nenhuma favorita ainda' : kind === 'offline' ? 'Nada salvo offline' : 'Lista vazia'}</h3>
      <p>${kind === 'favorites' ? 'Toque no coração de uma música para guardá-la aqui.' : kind === 'offline' ? 'Salve playlists ou músicas para ouvir sem internet — e sem travar com a tela desligada.' : 'Adicione músicas pelo menu ⋮ de cada faixa ou pela seleção múltipla (toque longo).'}</p>
      ${meta.editable ? html`<button class="btn btn-primary" data-a="add-songs" type="button">${icon('add')}Adicionar músicas</button>` : ''}</div>`;

    const organizeHtml = () => html`<div class="track-list" data-sort-list>${ids.map((tid, i) => {
      const t = track(tid);
      return t ? html`<div class="track" data-index="${i}" style="cursor:default">${art(t)}<div class="meta"><b class="t">${t.titulo}</b><span class="a"><span>${t.artista}</span></span></div><span class="icon-btn" data-drag style="cursor:grab;touch-action:none">${icon('drag-indicator')}</span></div>` : '';
    })}</div>`;

    const move = async (from, to) => {
      const [x] = ids.splice(from, 1);
      ids.splice(to, 0, x);
      state.playlistTracks.set(String(id), [...ids]);
      root.querySelector('[data-list]').innerHTML = String(organizeHtml());
      sortable(root.querySelector('[data-sort-list]'), move);
      try { await api('update_playlist_order', { body: { playlist_id: Number(id), song_ids: ids } }); } catch (e) { toastError(e); }
    };

    const moreMenu = () => sheet({
      body: String(html`<div class="menu-list">
        <button class="menu-item" data-m="add" type="button">${icon('add')}<span>Adicionar músicas</span></button>
        <button class="menu-item" data-m="organize" type="button">${icon('swap-vert')}<span>Organizar ordem</span></button>
        <button class="menu-item" data-m="rename" type="button">${icon('edit')}<span>Renomear</span></button>
        <button class="menu-item" data-m="share" type="button">${icon('share')}<span>Compartilhar lista (texto)</span></button>
        <div class="menu-sep"></div>
        <button class="menu-item danger" data-m="delete" type="button">${icon('delete')}<span>Excluir playlist</span></button></div>`),
      onOpen: (d, close) => d.addEventListener('click', async (e) => {
        const m = e.target.closest('[data-m]')?.dataset.m;
        if (!m) return;
        close();
        if (m === 'organize') { organizing = true; paint(); }
        else if (m === 'add') addSongs();
        else if (m === 'rename') {
          const n = await promptDialog({ title: 'Renomear playlist', label: 'Nome', value: meta.name });
          if (n) { try { await api('rename_playlist', { body: { playlist_id: Number(id), new_name: n } }); await refreshPlaylists(); paint(); toast('Playlist renomeada.', 'success'); } catch (err) { toastError(err); } }
        } else if (m === 'share') {
          const text = `🎵 ${meta.name}\n\n${ids.map((x, i) => `${i + 1}. ${track(x)?.titulo} — ${track(x)?.artista}`).join('\n')}`;
          if (navigator.share) navigator.share({ title: meta.name, text }).catch(() => {});
          else { navigator.clipboard?.writeText(text); toast('Lista copiada.', 'success'); }
        } else if (m === 'delete') {
          if (await confirmDialog(html`Excluir a playlist <b>${meta.name}</b>? As músicas continuam na biblioteca.`, { title: 'Excluir playlist', ok: 'Excluir', danger: true })) {
            try { await api('delete_playlist', { body: { playlist_id: Number(id) } }); await refreshPlaylists(); toast('Playlist excluída.', 'success'); location.hash = '#/library?tab=playlists'; } catch (err) { toastError(err); }
          }
        }
      }),
    });

    const addSongs = async () => {
      let list = [];
      try { list = (await api('get_songs_not_in_playlist', { query: { playlist_id: id } })).map((s) => Number(s.id)); } catch (e) { return toastError(e); }
      const chosen = new Set();
      sheet({
        title: `Adicionar a “${meta.name}”`,
        wide: true,
        body: String(html`<div class="search-box" style="margin-bottom:12px">${icon('search')}<input class="input" type="search" placeholder="Filtrar..." data-f></div>
          <div class="pick-list" style="max-height:56dvh">${list.map((tid) => { const t = track(tid); return t ? html`<label class="pick" data-n="${(t.titulo + ' ' + t.artista).toLowerCase()}"><input type="checkbox" value="${t.id}"><span class="grow">${t.titulo}<br><small>${t.artista}</small></span></label>` : ''; })}</div>`),
        foot: String(html`<button class="btn" data-close type="button">Cancelar</button><button class="btn btn-primary" data-ok type="button">Adicionar</button>`),
        onOpen: (d, close) => {
          d.querySelector('[data-f]').addEventListener('input', (e) => { const v = e.target.value.toLowerCase(); d.querySelectorAll('[data-n]').forEach((el) => { el.hidden = !el.dataset.n.includes(v); }); });
          d.addEventListener('change', (e) => { if (e.target.type === 'checkbox') e.target.checked ? chosen.add(Number(e.target.value)) : chosen.delete(Number(e.target.value)); d.querySelector('[data-ok]').textContent = chosen.size ? `Adicionar (${chosen.size})` : 'Adicionar'; });
          d.querySelector('[data-ok]').addEventListener('click', async () => {
            if (!chosen.size) return close();
            try {
              const r = await api('playlist_add_tracks', { body: { playlist_id: Number(id), track_ids: [...chosen] }, full: true });
              toast(r.message, 'success');
              close();
              await load(); refreshPlaylists(); paint();
            } catch (err) { toastError(err); }
          });
        },
      });
    };

    resolveMeta();
    root.innerHTML = String(html`${hero()}<div data-list>${skeletonList(8)}</div>`);
    load().then(paint).catch((e) => {
      root.querySelector('[data-list]').innerHTML = String(html`<div class="empty">${icon('wifi-off')}<h3>Não foi possível carregar</h3><p>${e.message}</p></div>`);
    });

    const offs = [
      bindTrackList(root, () => ids, () => meta.context, { playlistId: kind === 'playlist' ? id : null }),
      on(root, 'click', '[data-a]', async (e, b) => {
        const a = b.dataset.a;
        if (a === 'play') {
          // Esta lista já está no player: pausa/continua de onde parou. Outra lista: começa esta.
          if (isThis()) player.playing || player.wantsPlay ? player.pause('botão da playlist') : player.play();
          else player.playList(ids, 0, meta.context, { shuffle: false });
        }
        else if (a === 'shuffle') player.playList(ids, 0, meta.context, { shuffle: true });
        else if (a === 'pin') pin(ids, () => {});
        else if (a === 'unpin') { await unpin(ids); toast('Removidas do offline.'); paint(); }
        else if (a === 'more') moreMenu();
        else if (a === 'done') { organizing = false; paint(); toast('Ordem salva.', 'success'); }
        else if (a === 'add-songs') addSongs();
        else if (a === 'room') {
          if (!ids.length) return;
          player.playList(ids, 0, meta.context);
          const { createRoom } = await import('../features/room.js');
          const code = await createRoom();
          if (code) location.hash = `#/room/${code}`;
        }
      }),
      // Música editada, excluída, favoritada ou recém-importada: redesenha (agrupando eventos seguidos).
      listen('library', () => {
        if (organizing) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(async () => {
          if (kind === 'favorites' || kind === 'category' || kind === 'offline') await load();
          else ids = (await playlistTracks(id).catch(() => ids)).filter((x) => state.tracks.has(x)); // usa o cache; busca de novo só se foi invalidado
          if (!root.isConnected) return;
          const y = window.scrollY;
          paint();
          window.scrollTo(0, y);
        }, 80);
      }),
      listen('offline', () => { if (!organizing) { if (kind === 'offline') load().then(paint); else { const h = root.querySelector('.hero'); if (h) h.outerHTML = String(hero()); } } }),
      listen('player:state', refreshPlayBtn),
      listen('player:track', refreshPlayBtn),
      listen('playlist:changed', (key) => { if (String(key) === String(id)) load().then(paint); }),
    ];
    return () => { clearTimeout(refreshTimer); offs.forEach((f) => f()); };
  },
};
