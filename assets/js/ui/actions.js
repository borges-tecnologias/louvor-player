// Ações sobre músicas e playlists, compartilhadas por todas as telas.
import { html, icon, raw, formData } from '../lib/dom.js';
import { api, upload, downloadUrl, streamUrl } from '../lib/api.js';
import { state, track, upsertTrack, removeTrack, setPlaylists, emit } from '../lib/store.js';
import { art, plural, haptic, fmtTime } from '../lib/util.js';
import { sheet, toast, toastError, confirmDialog, promptDialog, busy } from './feedback.js';
import { player } from '../player/player.js';
import { pin, unpin } from '../features/offline.js';
import { getLyrics, setLyricsCache } from '../features/lyrics.js';

export async function refreshPlaylists() {
  try { setPlaylists(await api('playlists')); } catch { /* offline */ }
}

export async function toggleFavorite(id) {
  const t = track(id);
  if (!t) return;
  const want = !t.favorita;
  haptic(12);
  upsertTrack({ ...t, favorita: want });
  try {
    await api('favorite_toggle', { body: { track_id: t.id, favorite: want } });
  } catch (e) {
    upsertTrack({ ...t, favorita: !want });
    toastError(e);
  }
}

export async function playlistTracks(pid, { force = false } = {}) {
  const key = String(pid);
  if (!force && state.playlistTracks.has(key)) return state.playlistTracks.get(key);
  const list = await api('tracks', { query: { playlist_id: key } });
  for (const t of list) if (!state.tracks.has(Number(t.id))) upsertTrack(t);
  const ids = list.map((t) => Number(t.id));
  state.playlistTracks.set(key, ids);
  return ids;
}

/** Menu de contexto de uma música. ctx: { playlistId } quando aberto de uma playlist. */
export function trackMenu(id, ctx = {}) {
  const t = track(id);
  if (!t) return;
  const ownPlaylist = ctx.playlistId && /^\d+$/.test(String(ctx.playlistId));
  const isAdmin = state.user?.is_admin || state.isRealAdmin;
  const item = (action, ic, label, cls = '') => html`<button class="menu-item ${cls}" data-m="${action}" type="button">${icon(ic)}<span>${label}</span></button>`;
  const body = html`
    <div class="sheet-track">${art(t)}<div class="grow"><b class="ellipsis">${t.titulo}</b><small>${t.artista}${t.duracao ? ` • ${fmtTime(t.duracao)}` : ''}</small></div></div>
    <div class="menu-list">
      ${item('next', 'queue-play-next', 'Tocar a seguir')}
      ${item('queue', 'add-to-queue', 'Adicionar à fila')}
      ${item('playlist', 'playlist-add', 'Adicionar a uma playlist')}
      ${ownPlaylist ? item('remove', 'playlist-remove', 'Remover desta playlist') : ''}
      ${item('fav', t.favorita ? 'favorite-fill' : 'favorite', t.favorita ? 'Remover dos favoritos' : 'Favoritar')}
      ${state.pinned.has(t.id) ? item('unpin', 'offline-pin-fill', 'Remover do offline') : item('pin', 'download', 'Salvar para ouvir offline')}
      <div class="menu-sep"></div>
      ${item('worship', 'lyrics', t.tem_letra ? 'Modo Culto (letra em tela cheia)' : 'Modo Culto')}
      ${t.tem_letra ? item('share', 'format-quote', 'Compartilhar trecho da letra') : ''}
      ${item('edit', 'edit', t.pode_editar ? 'Editar informações e letra' : 'Playlists desta música')}
      ${item('download', 'cloud-download', 'Baixar MP3')}
      ${isAdmin ? html`<div class="menu-sep"></div>${item('delete', 'delete', 'Excluir música', 'danger')}` : ''}
    </div>`;
  sheet({
    body: String(body),
    onOpen: (d, close) => d.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      close();
      const m = b.dataset.m;
      if (m === 'next') player.playNext(t.id);
      else if (m === 'queue') player.addToQueue(t.id);
      else if (m === 'playlist') addToPlaylist([t.id]);
      else if (m === 'remove') removeFromPlaylist(ctx.playlistId, [t.id]);
      else if (m === 'fav') toggleFavorite(t.id);
      else if (m === 'pin') pin([t.id]);
      else if (m === 'unpin') { await unpin([t.id]); toast('Removida do offline.'); }
      else if (m === 'worship') import('../features/worship.js').then((w) => w.openWorship(t.id));
      else if (m === 'share') import('../features/share-card.js').then((s) => s.openShareCard(t.id));
      else if (m === 'edit') editTrack(t.id);
      else if (m === 'download') downloadTrack(t);
      else if (m === 'delete') deleteTrack(t.id);
    }),
  });
}

/** Seletor de playlists para adicionar uma ou várias músicas. */
export async function addToPlaylist(ids) {
  ids = ids.map(Number);
  const own = state.playlists.filter((p) => !p.is_smart);
  const body = html`
    <p class="text-2" style="margin-bottom:12px">${plural(ids.length, 'música selecionada', 'músicas selecionadas')}</p>
    <div class="pick-list">
      <button class="pick" data-new type="button"><span class="q-ico" style="width:40px;height:40px;border-radius:10px;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent)">${icon('add')}</span><span class="grow">Nova playlist</span></button>
      ${own.map((p) => html`<button class="pick" data-pl="${p.id}" type="button">${icon('queue-music')}<span class="grow">${p.name}</span><small>${p.track_count}</small></button>`)}
    </div>`;
  const s = sheet({
    title: 'Adicionar à playlist',
    body: String(body),
    onOpen: (d, close) => d.addEventListener('click', async (e) => {
      const b = e.target.closest('.pick');
      if (!b) return;
      if (b.hasAttribute('data-new')) {
        close();
        const name = await promptDialog({ title: 'Nova playlist', label: 'Nome', placeholder: 'Ex.: Culto de domingo', ok: 'Criar' });
        if (name) createPlaylist(name, ids);
        return;
      }
      const pid = Number(b.dataset.pl);
      close();
      try {
        const r = await api('playlist_add_tracks', { body: { playlist_id: pid, track_ids: ids }, full: true });
        state.playlistTracks.delete(String(pid));
        toast(r.message, 'success');
        refreshPlaylists();
      } catch (err) { toastError(err); }
    }),
  });
  return s.done;
}

export async function createPlaylist(name, ids = []) {
  try {
    const r = await api('playlist_create', { body: { name, track_ids: ids }, full: true });
    toast(ids.length ? `Playlist “${name}” criada com ${plural(ids.length, 'música', 'músicas')}.` : `Playlist “${name}” criada.`, 'success');
    await refreshPlaylists();
    return r.id;
  } catch (e) { toastError(e); return null; }
}

export async function removeFromPlaylist(pid, ids) {
  try {
    const r = await api('playlist_remove_track', { body: { playlist_id: Number(pid), track_ids: ids }, full: true });
    const key = String(pid);
    if (state.playlistTracks.has(key)) state.playlistTracks.set(key, state.playlistTracks.get(key).filter((x) => !ids.includes(x)));
    toast(r.message, 'success');
    emit('playlist:changed', key);
    refreshPlaylists();
  } catch (e) { toastError(e); }
}

/** Edição de música (dono/admin) — ou só as playlists, para os demais. */
/* ---------------------------------------------------------------------------
 * Fila de edição: depois de enviar/importar, abre "Editar música" de cada
 * música nova, uma após a outra (inclusive as que chegarem enquanto edita).
 * ------------------------------------------------------------------------- */
const editQueue = [];
let editing = false;
let editTotal = 0;
let editDone = 0;
export function queueEdit(ids) {
  for (const id of [].concat(ids).map(Number)) if (id && !editQueue.includes(id)) { editQueue.push(id); editTotal++; }
  if (!editing) nextEdit();
}
async function nextEdit() {
  const id = editQueue.shift();
  if (!id) { editing = false; editTotal = 0; editDone = 0; return; }
  editing = true;
  editDone++;
  if (!track(id)) { try { upsertTrack(await api('track', { query: { id } })); } catch { /* ignore */ } }
  const step = editTotal > 1 ? { n: editDone, total: editTotal } : null;
  await editTrack(id, { fresh: true, step });
  setTimeout(nextEdit, 250);
}

/**
 * Baixar o MP3. Sem internet, funciona se a música estiver salva no aparelho
 * (o Service Worker entrega do cache); se não estiver, avisa em vez de ficar esperando.
 */
export async function downloadTrack(t) {
  if (!t) return;
  const name = `${t.artista} - ${t.titulo}`.replace(/[\\/:*?"<>|]+/g, ' ').trim();
  const save = (href) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = `${name}.mp3`;
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
  };
  // Salva no aparelho: entrega o arquivo local (blob:). O gerenciador de downloads do Android
  // não passa pelo app e ficaria "aguardando a rede" com um endereço da internet.
  if (state.cached?.has(t.id) && 'caches' in window) {
    try {
      const res = await caches.match(streamUrl(t.id));
      if (res?.ok) {
        const blob = await res.blob();
        if (blob.size > 2048) {
          const file = new File([blob], `${name}.mp3`, { type: 'audio/mpeg' });
          // Sem internet, o gerenciador de downloads do Chrome (Android) deixa tudo "pendente,
          // aguardando a rede" — até arquivos locais. Então gravamos por outros caminhos:
          if (!navigator.onLine) {
            // 1) "Salvar como": grava direto na pasta escolhida (navegadores que oferecem).
            if (window.showSaveFilePicker) {
              try {
                const handle = await window.showSaveFilePicker({ suggestedName: file.name, types: [{ description: 'Áudio MP3', accept: { 'audio/mpeg': ['.mp3'] } }] });
                const w = await handle.createWritable();
                await w.write(file);
                await w.close();
                toast(`“${t.titulo}” salva no aparelho.`, 'success');
                return;
              } catch (e) { if (e?.name === 'AbortError') return; /* tenta o próximo caminho */ }
            }
            // 2) Menu de compartilhar com o arquivo: "Salvar em Arquivos", Drive, WhatsApp...
            if (navigator.canShare?.({ files: [file] })) {
              try {
                await navigator.share({ files: [file], title: name });
                return;
              } catch (e) { if (e?.name === 'AbortError') return; }
            }
          }
          // 3) Download comum do arquivo local.
          const url = URL.createObjectURL(file);
          save(url);
          setTimeout(() => URL.revokeObjectURL(url), 120000);
          toast(navigator.onLine ? `“${t.titulo}” salva em Downloads (do aparelho, sem usar internet).` : `“${t.titulo}”: se ficar “pendente”, use o menu de compartilhar para salvar sem internet.`, navigator.onLine ? 'success' : 'info');
          return;
        }
      }
    } catch { /* segue pelo caminho normal */ }
  }
  if (!navigator.onLine) {
    toast(`Sem internet: “${t.titulo}” não está salva no aparelho. Salve-a offline quando estiver conectado.`, 'warning');
    return;
  }
  save(downloadUrl(t.id, name));
  toast(`Baixando “${t.titulo}”...`);
}

/** Abre a busca da letra no Google, já com artista e título. */
export function searchLyrics(artist, title) {
  const q = `${artist || ''} ${title || ''} letra`.replace(/\s+/g, ' ').trim();
  window.open(`https://www.google.com/search?q=${encodeURIComponent(q)}`, '_blank', 'noopener');
}

/** Reduz fotos grandes no próprio aparelho antes de enviar (mais rápido no 4G). */
async function shrinkImage(file, max = 1280) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.min(bmp.width, bmp.height));
    if (k === 1 && file.size < 1.5 * 1048576) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.9));
  } catch { return file; }
}

/** Escolha da capa dentro de "Editar música": arquivo, colar ou arrastar; música ou álbum. */
function coverEditor(d, t) {
  const box = d.querySelector('[data-cover]');
  const preview = box.querySelector('[data-cover-drop]');
  const badge = box.querySelector('[data-cover-badge]');
  const removeBtn = box.querySelector('[data-cover-remove]');
  const undoBtn = box.querySelector('[data-cover-undo]');
  const scopeEl = box.querySelector('[data-cover-scope]');
  const albumBtn = box.querySelector('[data-album-label]');
  const form = d.querySelector('form');
  const original = preview.innerHTML;
  let blob = null;      // nova imagem escolhida
  let remote = null;    // capa escolhida na busca (iTunes/Deezer), baixada pelo servidor
  let remove = false;   // remover a capa atual
  let scope = 'song';
  let url = null;

  const albumCount = () => {
    const album = form.elements.namedItem('album').value.trim();
    const artist = form.elements.namedItem('artist').value.trim();
    let n = 0;
    for (const x of state.tracks.values()) if (x.album === album && x.artista === artist && x.pode_editar) n++;
    if (album !== t.album || artist !== t.artista) n++; // esta música passará a fazer parte do álbum
    return { n: Math.max(n, 1), album };
  };
  const paint = () => {
    const changed = !!blob || !!remote || remove;
    badge.hidden = !changed;
    badge.textContent = remove ? 'Sem capa' : 'Nova';
    undoBtn.hidden = !changed;
    removeBtn.hidden = remove || !t.cover_art;
    const { n, album } = albumCount();
    scopeEl.hidden = !changed || n < 2;
    albumBtn.textContent = `Álbum “${album || 'sem nome'}” (${n})`;
    scopeEl.querySelectorAll('[data-scope]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.scope === scope)));
    if (n < 2) scope = 'song';
  };
  const choose = async (file) => {
    if (!file || !/^image\//.test(file.type)) { toast('Escolha um arquivo de imagem (JPG, PNG ou WEBP).', 'warning'); return; }
    if (file.size > 25 * 1048576) { toast('Imagem grande demais (máx. 25 MB).', 'warning'); return; }
    blob = await shrinkImage(file);
    remote = null;
    remove = false;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    preview.querySelector('.art')?.remove();
    preview.insertAdjacentHTML('afterbegin', `<div class="art has-img"><img src="${url}" alt=""></div>`);
    paint();
  };
  box.querySelector('[data-cover-file]').addEventListener('change', (e) => { choose(e.target.files[0]); e.target.value = ''; });
  removeBtn.addEventListener('click', () => {
    blob = null; remote = null; remove = true;
    preview.querySelector('.art')?.remove();
    preview.insertAdjacentHTML('afterbegin', String(art({ ...t, cover_art: null })));
    paint();
  });
  undoBtn.addEventListener('click', () => { blob = null; remote = null; remove = false; scope = 'song'; preview.innerHTML = original; badge.hidden = true; paint(); });
  scopeEl.addEventListener('click', (e) => { const b = e.target.closest('[data-scope]'); if (b) { scope = b.dataset.scope; paint(); } });
  form.addEventListener('input', (e) => { if (['album', 'artist'].includes(e.target.name)) paint(); });
  preview.addEventListener('dragover', (e) => { e.preventDefault(); preview.classList.add('over'); });
  preview.addEventListener('dragleave', () => preview.classList.remove('over'));
  preview.addEventListener('drop', (e) => { e.preventDefault(); preview.classList.remove('over'); choose(e.dataTransfer.files[0]); });
  preview.addEventListener('click', () => box.querySelector('[data-cover-file]').click());
  d.addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); choose(item.getAsFile()); }
  });
  d.addEventListener('close', () => url && URL.revokeObjectURL(url));

  // Buscar capa: Apple Music + Deezer (pelo servidor) e atalho para o Google Imagens.
  box.querySelector('[data-cover-search]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const el = form.elements;
    const q = { artist: el.namedItem('artist').value.trim(), title: el.namedItem('title').value.trim(), album: el.namedItem('album').value.trim() };
    btn.disabled = true;
    let res;
    try { res = await api('cover_search', { query: q }); } catch (err) { btn.disabled = false; toastError(err); return; }
    btn.disabled = false;
    sheet({
      title: 'Buscar capa',
      wide: true,
      body: String(html`
        <p class="muted" style="margin-bottom:12px">Resultados para <b>${q.artist} — ${q.title}</b>. Toque numa capa para usá-la.</p>
        ${res.results.length ? html`<div class="cover-grid">${res.results.map((r, i) => html`
          <button class="cover-pick" type="button" data-i="${i}" title="${r.album}">
            <img src="${r.thumb}" alt="" loading="lazy" referrerpolicy="no-referrer">
            <span><b>${r.album || r.title}</b><small>${r.artist} • ${r.source}</small></span>
          </button>`)}</div>` : html`<div class="empty">${icon('image-search')}<h3>Nenhuma capa encontrada</h3><p>Tente ajustar artista e título, ou procure no Google Imagens.</p></div>`}`),
      foot: String(html`<a class="btn" href="${res.google}" target="_blank" rel="noopener">${icon('search', 'sm')}Procurar no Google Imagens</a><button class="btn" data-close type="button">Fechar</button>`),
      onOpen: (sd, close) => sd.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-i]');
        if (!b) return;
        const r = res.results[Number(b.dataset.i)];
        remote = r.url; blob = null; remove = false;
        preview.querySelector('.art')?.remove();
        preview.insertAdjacentHTML('afterbegin', `<div class="art has-img"><img src="${r.thumb}" alt="" referrerpolicy="no-referrer"></div>`);
        paint();
        close();
        toast('Capa escolhida. Clique em Salvar para aplicar.', 'success');
      }),
    });
  });
  paint();

  return {
    pending: () => !!blob || !!remote || remove,
    save: () => {
      const fd = new FormData();
      fd.append('song_id', t.id);
      fd.append('scope', scope);
      if (remove) fd.append('remove', '1');
      else if (remote) fd.append('cover_url', remote);
      else fd.append('cover', blob, 'capa.jpg');
      return upload('track_cover', fd);
    },
  };
}

/** Editar música. Retorna uma Promise que resolve quando a janela fecha. */
export async function editTrack(id, { fresh = false, step = null } = {}) {
  const t = track(id);
  if (!t) return;
  let lyrics = '';
  let inPlaylists = [];
  try {
    [lyrics, inPlaylists] = await Promise.all([
      t.tem_letra ? getLyrics(t.id, { force: true }) : Promise.resolve(''),
      api('get_song_playlists', { query: { id: t.id } }),
    ]);
  } catch (e) { return toastError(e); }
  const can = t.pode_editar;
  const own = state.playlists.filter((p) => !p.is_smart);
  const body = html`
    <form class="form" id="edit-form">
      ${fresh ? html`<div class="fresh-note">${icon('check-circle')}<div><b>Música adicionada${step ? ` (${step.n} de ${step.total})` : ''}!</b><small>Confira título, artista e categoria e cole a letra. Use “Buscar letra” para achar no Google.</small></div></div>` : ''}
      ${can ? html`
        <div class="cover-edit" data-cover>
          <div class="cover-preview" data-cover-drop title="Arraste uma imagem aqui">${art(t)}<span class="cover-badge" hidden data-cover-badge>Nova</span></div>
          <div class="cover-side">
            <div class="field-head"><span class="label">Capa</span></div>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <label class="btn btn-sm">${icon('add-photo-alternate', 'sm')}Escolher imagem<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden data-cover-file></label>
              <button class="btn btn-sm" type="button" data-cover-search>${icon('image-search', 'sm')}Buscar capa</button>
              <button class="btn btn-sm btn-ghost" type="button" data-cover-remove ${raw(t.cover_art ? '' : 'hidden')}>${icon('hide-image', 'sm')}Remover capa</button>
              <button class="btn btn-sm btn-ghost" type="button" data-cover-undo hidden>Desfazer</button>
            </div>
            <div class="seg seg-sm cover-scope" role="radiogroup" data-cover-scope hidden>
              <button type="button" role="radio" data-scope="song" aria-checked="true">Só esta música</button>
              <button type="button" role="radio" data-scope="album" aria-checked="false" data-album-label>Álbum inteiro</button>
            </div>
            <small class="muted" data-cover-hint>JPG, PNG ou WEBP. A imagem é recortada em quadrado. Você também pode colar (Ctrl+V) ou arrastar.</small>
          </div>
        </div>
        <div class="form-row">
          <label class="field"><span>Título</span><input class="input" name="title" value="${t.titulo}" required maxlength="250"></label>
          <label class="field"><span>Artista</span><input class="input" name="artist" value="${t.artista}" maxlength="250"></label>
        </div>
        <div class="form-row">
          <label class="field"><span>Álbum</span><input class="input" name="album" value="${t.album}" maxlength="250"></label>
          <label class="field"><span>Categoria</span>
            <select class="select" name="category_id">${state.categories.map((c) => html`<option value="${c.id}" ${raw(Number(c.id) === Number(t.categoria_id) || c.name === t.categoria ? 'selected' : '')}>${c.name}</option>`)}</select>
          </label>
        </div>
        <div class="field">
          <div class="field-head"><span>Letra</span><button class="btn btn-sm lyr-search" type="button" data-lyr-search>${icon('search', 'sm')}Buscar letra</button></div>
          <textarea class="textarea" name="lyrics" rows="10" placeholder="Cole a letra aqui. Deixe uma linha em branco entre as estrofes.">${lyrics}</textarea>
        </div>`
      : html`<p class="text-2">Só quem enviou a música ou um administrador pode alterar título, artista e letra. Você pode organizar suas playlists:</p>`}
      ${own.length ? html`<div class="field"><span>Nas suas playlists</span><div class="pick-list" style="max-height:220px">
        ${own.map((p) => html`<label class="pick"><input type="checkbox" name="pl" value="${p.id}" ${raw(inPlaylists.includes(Number(p.id)) ? 'checked' : '')}><span class="grow">${p.name}</span></label>`)}
      </div></div>` : ''}
    </form>`;
  const s = sheet({
    title: can ? 'Editar música' : t.titulo,
    wide: can,
    body: String(body),
    foot: String(html`<button class="btn" data-close type="button">${fresh ? 'Depois' : 'Cancelar'}</button><button class="btn btn-primary" type="submit" form="edit-form">${step && step.n < step.total ? 'Salvar e próxima' : 'Salvar'}</button>`),
    onOpen: (d, close) => {
      const cover = can ? coverEditor(d, t) : null;
      d.querySelector('[data-lyr-search]')?.addEventListener('click', () => {
        const el = d.querySelector('form').elements;
        searchLyrics(el.namedItem('artist')?.value ?? t.artista, el.namedItem('title')?.value ?? t.titulo);
      });
      d.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      const payload = { song_id: t.id, playlists: [...d.querySelectorAll('[name="pl"]:checked')].map((c) => Number(c.value)) };
      if (can) Object.assign(payload, { title: f.title, artist: f.artist, album: f.album, category_id: Number(f.category_id), lyrics: d.querySelector('[name="lyrics"]').value });
      await busy(d.querySelector('[type="submit"]'), async () => {
        try {
          const r = await api('track_update', { body: payload, full: true });
          if (r.data) upsertTrack(r.data);
          if (cover?.pending()) {
            const c = await cover.save();
            for (const ct of c.data?.tracks || []) upsertTrack(ct);
            if ((c.data?.tracks || []).some((x) => x.id === player.currentId)) player.refreshMetadata();
            r.message = c.message;
          }
          if (can) setLyricsCache(t.id, (payload.lyrics || '').trim());
          state.playlistTracks.clear();
          refreshPlaylists();
          if (player.currentId === t.id) player.refreshMetadata();
          toast(r.message, 'success');
          close();
        } catch (err) { toastError(err); }
      });
      });
    },
  });
  return s.done;
}

export async function deleteTrack(id) {
  const t = track(id);
  if (!t) return;
  if (!(await confirmDialog(html`Excluir <b>${t.titulo}</b> permanentemente? O arquivo será apagado do servidor e sairá de todas as playlists.`, { title: 'Excluir música', ok: 'Excluir', danger: true }))) return;
  try {
    await api('delete_song', { body: { song_id: t.id } });
    removeTrack(t.id);
    state.playlistTracks.clear();
    refreshPlaylists();
    toast('Música excluída.', 'success');
  } catch (e) { toastError(e); }
}
