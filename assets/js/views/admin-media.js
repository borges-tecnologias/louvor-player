/**
 * Administração → Capas e Letras.
 * Lista todas as músicas, filtra as sem capa / sem letra, busca capas automaticamente
 * (Apple Music + Deezer) e pede confirmação de cada sugestão, pois pode vir uma capa errada.
 * Também permite escolher outra da lista, procurar no Google Imagens, enviar/colar uma imagem
 * e editar a letra com a busca no Google.
 */
import { html, icon, raw, on } from '../lib/dom.js';
import { state, upsertTrack } from '../lib/store.js';
import { api, upload } from '../lib/api.js';
import { art, norm, plural } from '../lib/util.js';
import { sheet, toast, toastError, confirmDialog, busy } from '../ui/feedback.js';
import { searchLyrics } from '../ui/actions.js';
import { player } from '../player/player.js';
import { getLyrics, setLyricsCache } from '../features/lyrics.js';

const FILTERS = [['all', 'Todas'], ['nocover', 'Sem capa'], ['nolyrics', 'Sem letra']];

/** Atualiza a música no restante do app (biblioteca, player) se ela já estiver carregada lá. */
function syncTrack(t) {
  if (state.tracks.has(Number(t.id))) upsertTrack(t);
  if (player.currentId === Number(t.id)) player.refreshMetadata();
}

/** Reduz fotos grandes antes de enviar. */
async function shrink(file, max = 1280) {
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

/** Mostra a capa em tamanho grande (clique ou Esc para fechar). */
function zoomImage(src, caption = '') {
  const d = document.createElement('dialog');
  d.className = 'zoom-view';
  d.innerHTML = String(html`<figure><img src="${src}" alt="" referrerpolicy="no-referrer">${caption ? html`<figcaption>${caption}</figcaption>` : ''}</figure><button class="icon-btn" type="button" aria-label="Fechar">${icon('close')}</button>`);
  document.body.append(d);
  const close = () => { d.close(); d.remove(); };
  d.addEventListener('click', close);
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  d.showModal();
}

export function mediaPanel(el) {
  let tracks = [];
  let filter = 'nocover';
  let q = '';
  let loaded = false;
  let alive = true;
  const sugg = new Map();      // id → { results, i, google } (sugestão aguardando confirmação)
  const none = new Set();      // ids sem resultado na busca automática
  let auto = null;             // { done, total, stop }

  const byId = (id) => tracks.find((t) => t.id === Number(id));
  const counts = () => ({
    all: tracks.length,
    nocover: tracks.filter((t) => !t.cover_art).length,
    nolyrics: tracks.filter((t) => !t.tem_letra).length,
  });
  const visible = () => {
    const nq = norm(q);
    return tracks.filter((t) => (filter === 'nocover' ? !t.cover_art : filter === 'nolyrics' ? !t.tem_letra : true)
      && (!nq || norm(`${t.titulo} ${t.artista} ${t.album}`).includes(nq)));
  };

  const load = async () => {
    try {
      const r = await api('admin_media_list');
      tracks = r.tracks;
      loaded = true;
      if (filter === 'nocover' && !r.totals.no_cover) filter = r.totals.no_lyrics ? 'nolyrics' : 'all';
      paint();
    } catch (e) {
      el.innerHTML = String(html`<div class="empty">${icon('error')}<h3>Erro ao carregar</h3><p>${e.message}</p></div>`);
    }
  };

  const replaceTrack = (t) => {
    const k = tracks.findIndex((x) => x.id === Number(t.id));
    if (k >= 0) tracks[k] = { ...tracks[k], ...t };
    syncTrack(t);
  };

  /* --- Linha da música ---------------------------------------------------- */
  const row = (t) => {
    const s = sugg.get(t.id);
    const pick = s ? s.results[s.i] : null;
    return html`<div class="track media-row ${s ? 'has-sugg' : ''}" data-id="${t.id}">
      <div class="media-art ${t.cover_art ? 'can-zoom' : ''}" ${raw(t.cover_art ? `data-zoom="${encodeURI(t.cover_art).replace(/"/g, "%22")}" title="Clique para ampliar"` : '')}>${art(t)}</div>
      <div class="meta">
        <b class="t">${t.titulo}</b>
        <span class="a"><span>${t.artista}${t.album && t.album !== 'Álbum Desconhecido' ? ` • ${t.album}` : ''}</span></span>
        <span class="media-tags">
          ${t.cover_art ? '' : html`<span class="pill warn">${icon('hide-image', 'xs')}Sem capa</span>`}
          ${t.tem_letra ? '' : html`<span class="pill warn">${icon('lyrics', 'xs')}Sem letra</span>`}
          ${t.visibilidade !== 1 ? html`<span class="pill">${t.visibilidade === 0 ? 'Pendente' : 'Privada'}</span>` : ''}
          ${none.has(t.id) && !s ? html`<span class="pill bad">Nenhuma capa encontrada</span>` : ''}
        </span>
      </div>
      <div class="end media-actions">
        <button class="btn btn-sm" data-m="cover" type="button" title="Escolher capa">${icon('image-search', 'sm')}<span>Capa</span></button>
        <button class="btn btn-sm" data-m="lyrics" type="button" title="Editar letra">${icon('lyrics', 'sm')}<span>Letra</span></button>
      </div>
      ${pick ? html`<div class="sugg">
        <button class="sugg-img can-zoom" type="button" data-zoom="${pick.url}" data-zoom-cap="Sugestão: ${pick.album || pick.title} — ${pick.artist}" title="Clique para ampliar" aria-label="Ampliar capa sugerida"><img src="${pick.thumb}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>
        <div class="sugg-txt"><b>Esta capa está correta?</b><small>${pick.album || pick.title} — ${pick.artist} • ${pick.source}</small></div>
        <div class="sugg-btns">
          <button class="btn btn-sm btn-primary" data-m="confirm" type="button">${icon('check', 'sm')}Confirmar</button>
          ${s.results.length > 1 ? html`<button class="btn btn-sm" data-m="list" type="button">Escolher na lista (${s.results.length})</button>` : ''}
          <a class="btn btn-sm" href="${s.google}" target="_blank" rel="noopener">${icon('search', 'sm')}Google</a>
          <button class="btn btn-sm btn-ghost" data-m="manual" type="button">${icon('add-photo-alternate', 'sm')}Enviar imagem</button>
          <button class="icon-btn sm" data-m="discard" type="button" title="Descartar sugestão" aria-label="Descartar sugestão">${icon('close', 'sm')}</button>
        </div>
      </div>` : ''}
    </div>`;
  };

  const paint = () => {
    if (!alive) return;
    if (!loaded) { el.innerHTML = '<div class="skeleton" style="height:200px"></div>'; return; }
    const c = counts();
    const list = visible();
    const autoTargets = list.filter((t) => !t.cover_art && !sugg.has(t.id)).length;
    const focused = document.activeElement?.matches?.('[data-m-search]');
    el.innerHTML = String(html`
      <div class="media-tools">
        <div class="seg seg-sm" role="tablist">${FILTERS.map(([k, label]) => html`<button type="button" role="tab" data-filter="${k}" aria-selected="${filter === k}">${label} (${c[k]})</button>`)}</div>
        <input class="input media-search" type="search" placeholder="Buscar por título, artista ou álbum" value="${q}" data-m-search>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          ${auto
            ? html`<button class="btn" data-m="auto-stop" type="button">Parar busca</button>`
            : html`<button class="btn btn-primary" data-m="auto" type="button" ${raw(autoTargets ? '' : 'disabled')} title="Busca capas para as músicas sem capa desta lista">${icon('auto-awesome', 'sm')}Buscar capas automaticamente${autoTargets ? ` (${autoTargets})` : ''}</button>`}
          ${sugg.size && !auto ? html`<button class="btn" data-m="confirm-all" type="button">${icon('check', 'sm')}Confirmar todas (${sugg.size})</button>` : ''}
        </div>
      </div>
      ${auto ? html`<div class="card media-progress"><div class="row" style="justify-content:space-between"><b>Buscando capas... ${auto.done} de ${auto.total}</b><span class="tabular">${Math.round((auto.done / Math.max(1, auto.total)) * 100)}%</span></div><div class="media-bar"><i style="width:${(auto.done / Math.max(1, auto.total)) * 100}%"></i></div><small class="muted">Confira cada sugestão abaixo: a capa encontrada pode estar errada.</small></div>` : ''}
      ${sugg.size && !auto ? html`<p class="muted media-hint">${icon('info', 'xs')} ${plural(sugg.size, 'capa sugerida aguarda', 'capas sugeridas aguardam')} confirmação. Confira cada uma: se estiver errada, escolha outra na lista, procure no Google ou envie uma imagem.</p>` : ''}
      ${list.length
        ? html`<div class="track-list media-list">${list.map(row)}</div>`
        : html`<div class="empty">${icon('check-circle')}<h3>${q ? 'Nada encontrado' : filter === 'nocover' ? 'Todas as músicas têm capa' : filter === 'nolyrics' ? 'Todas as músicas têm letra' : 'Nenhuma música'}</h3></div>`}`);
    if (focused) { const i = el.querySelector('[data-m-search]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  };

  /* --- Aplicar capa --------------------------------------------------------- */
  const applyCover = async (t, { url, file, remove }) => {
    const fd = new FormData();
    fd.append('song_id', t.id);
    fd.append('scope', 'song');
    if (remove) fd.append('remove', '1');
    else if (url) fd.append('cover_url', url);
    else fd.append('cover', file, 'capa.jpg');
    const r = await upload('track_cover', fd);
    for (const ct of r.data?.tracks || []) replaceTrack(ct);
    sugg.delete(t.id);
    none.delete(t.id);
    return r;
  };

  /* --- Janela de capa: lista de resultados, Google, enviar/colar imagem ---- */
  const coverSheet = (t, preset = null) => {
    let res = preset;
    const grid = () => (!res ? html`<div class="skeleton" style="height:180px"></div>`
      : res.results.length ? html`<div class="cover-grid">${res.results.map((r, i) => html`
          <button class="cover-pick" type="button" data-i="${i}" title="${r.album}">
            <img src="${r.thumb}" alt="" loading="lazy" referrerpolicy="no-referrer">
            <span><b>${r.album || r.title}</b><small>${r.artist} • ${r.source}</small></span>
          </button>`)}</div>`
      : html`<div class="empty" style="padding:24px">${icon('image-search')}<h3>Nenhuma capa encontrada</h3><p>Procure no Google Imagens ou envie uma imagem.</p></div>`);
    const google = () => res?.google || `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${t.artista} ${t.titulo} capa`)}`;
    return sheet({
      title: 'Capa da música',
      wide: true,
      body: String(html`
        <div class="media-cover-head">${art(t)}<div><b>${t.titulo}</b><small class="muted">${t.artista}</small></div></div>
        <p class="muted" style="margin:12px 0">Toque na capa correta. Se nenhuma servir, procure no Google Imagens, copie a imagem e cole aqui (Ctrl+V), ou envie um arquivo do aparelho.</p>
        <div data-grid>${grid()}</div>`),
      foot: String(html`
        ${t.cover_art ? html`<button class="btn btn-ghost" data-act="remove" type="button">${icon('hide-image', 'sm')}Remover capa</button>` : ''}
        <a class="btn" data-google href="${google()}" target="_blank" rel="noopener">${icon('search', 'sm')}Google Imagens</a>
        <label class="btn">${icon('add-photo-alternate', 'sm')}Enviar imagem<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden data-file></label>`),
      onOpen: async (d, close) => {
        const apply = async (opts, btn) => {
          d.classList.add('is-busy');
          try { const r = await applyCover(t, opts); toast(r.message, 'success'); close(); paint(); } catch (err) { toastError(err); } finally { d.classList.remove('is-busy'); }
        };
        const useFile = async (file) => {
          if (!file || !/^image\//.test(file.type)) { toast('Escolha um arquivo de imagem (JPG, PNG ou WEBP).', 'warning'); return; }
          if (file.size > 25 * 1048576) { toast('Imagem grande demais (máx. 25 MB).', 'warning'); return; }
          apply({ file: await shrink(file) });
        };
        d.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-i]');
          if (b) apply({ url: res.results[Number(b.dataset.i)].url });
          else if (e.target.closest('[data-act="remove"]')) {
            if (await confirmDialog(html`Remover a capa de <b>${t.titulo}</b>?`, { ok: 'Remover' })) apply({ remove: true });
          }
        });
        d.querySelector('[data-file]').addEventListener('change', (e) => useFile(e.target.files[0]));
        d.addEventListener('paste', (e) => {
          const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
          if (item) { e.preventDefault(); useFile(item.getAsFile()); }
        });
        if (!res) {
          try { res = await api('cover_search', { query: { artist: t.artista, title: t.titulo, album: t.album === 'Álbum Desconhecido' ? '' : t.album } }); }
          catch (err) { res = { results: [], google: google() }; toastError(err); }
          d.querySelector('[data-grid]').innerHTML = String(grid());
          d.querySelector('[data-google]').href = google();
        }
      },
    });
  };

  /* --- Janela de letra: Buscar no Google, colar, salvar ---------------------- */
  const lyricsSheet = async (t) => {
    let text = '';
    try { text = t.tem_letra ? await getLyrics(t.id, { force: true }) : ''; } catch (err) { toastError(err); return; }
    sheet({
      title: 'Letra da música',
      wide: true,
      body: String(html`<form class="form" id="lyr-form">
        <div class="media-cover-head">${art(t)}<div><b>${t.titulo}</b><small class="muted">${t.artista}</small></div></div>
        <div class="field">
          <div class="field-head"><span>Letra</span><button class="btn btn-sm lyr-search" type="button" data-lyr-search>${icon('search', 'sm')}Buscar letra no Google</button></div>
          <textarea class="textarea" name="lyrics" rows="14" placeholder="Cole a letra aqui. Deixe uma linha em branco entre as estrofes.">${text}</textarea>
        </div></form>`),
      foot: String(html`<button class="btn" data-close type="button">Cancelar</button><button class="btn btn-primary" type="submit" form="lyr-form">Salvar letra</button>`),
      onOpen: (d, close) => {
        d.querySelector('[data-lyr-search]').addEventListener('click', () => searchLyrics(t.artista, t.titulo));
        d.querySelector('form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const lyric = d.querySelector('[name="lyrics"]').value.trim();
          await busy(d.querySelector('[type="submit"]'), async () => {
            try {
              const r = await api('update_lyrics', { body: { song_id: t.id, lyric_text: lyric }, full: true });
              setLyricsCache(t.id, lyric);
              replaceTrack({ id: t.id, tem_letra: lyric !== '' });
              toast(r.message, 'success');
              close();
              paint();
            } catch (err) { toastError(err); }
          });
        });
      },
    });
  };

  /* --- Busca automática (2 por vez) ------------------------------------------ */
  const runAuto = async () => {
    const targets = visible().filter((t) => !t.cover_art && !sugg.has(t.id));
    if (!targets.length) return;
    auto = { done: 0, total: targets.length, stop: false };
    paint();
    let k = 0;
    const worker = async () => {
      while (auto && !auto.stop && k < targets.length) {
        const t = targets[k++];
        try {
          const r = await api('cover_search', { query: { artist: t.artista, title: t.titulo, album: t.album === 'Álbum Desconhecido' ? '' : t.album } });
          if (r.results.length) { sugg.set(t.id, { results: r.results, i: 0, google: r.google }); none.delete(t.id); } else none.add(t.id);
        } catch { none.add(t.id); }
        if (!auto) return;
        auto.done++;
        paint();
      }
    };
    await Promise.all([worker(), worker()]);
    const found = targets.filter((t) => sugg.has(t.id)).length;
    const stopped = auto?.stop;
    auto = null;
    paint();
    if (alive) toast(`${stopped ? 'Busca interrompida. ' : ''}${plural(found, 'capa sugerida', 'capas sugeridas')}. Confirme cada uma.`, found ? 'success' : 'info');
  };

  const offs = [
    on(el, 'click', '[data-zoom]', (e, z) => {
      const t = byId(z.closest('[data-id]')?.dataset.id);
      zoomImage(z.dataset.zoom, z.dataset.zoomCap || (t ? `${t.titulo} — ${t.artista}` : ''));
    }),
    on(el, 'click', '[data-filter]', (e, b) => { filter = b.dataset.filter; paint(); }),
    on(el, 'input', '[data-m-search]', (e, i) => { q = i.value; paint(); }),
    on(el, 'click', '[data-m]', async (e, b) => {
      const m = b.dataset.m;
      const t = byId(b.closest('[data-id]')?.dataset.id);
      if (m === 'auto') runAuto();
      else if (m === 'auto-stop') { if (auto) auto.stop = true; }
      else if (m === 'confirm-all') {
        const items = [...sugg.entries()];
        if (!(await confirmDialog(html`Aplicar as ${items.length} capas sugeridas sem conferir uma a uma? Alguma pode estar errada.`, { ok: 'Aplicar todas' }))) return;
        await busy(b, async () => {
          let ok = 0;
          for (const [id, s] of items) {
            const tt = byId(id);
            if (!tt) continue;
            try { await applyCover(tt, { url: s.results[s.i].url }); ok++; } catch { /* mantém a sugestão para tentar de novo */ }
          }
          toast(`${plural(ok, 'capa aplicada', 'capas aplicadas')}.`, 'success');
        });
        paint();
      } else if (!t) {
        /* nada */
      } else if (m === 'cover') coverSheet(t);
      else if (m === 'lyrics') lyricsSheet(t);
      else if (m === 'confirm') {
        const s = sugg.get(t.id);
        await busy(b, async () => {
          try { const r = await applyCover(t, { url: s.results[s.i].url }); toast(r.message, 'success'); } catch (err) { toastError(err); }
        });
        paint();
      } else if (m === 'list') {
        const s = sugg.get(t.id);
        coverSheet(t, { results: s.results, google: s.google });
      } else if (m === 'manual') {
        // Escolhe a imagem direto do aparelho (sem abrir outra janela).
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif' });
        input.addEventListener('change', async () => {
          const file = input.files[0];
          if (!file || !/^image\//.test(file.type)) return;
          try { const r = await applyCover(t, { file: await shrink(file) }); toast(r.message, 'success'); paint(); } catch (err) { toastError(err); }
        });
        input.click();
      } else if (m === 'discard') { sugg.delete(t.id); paint(); }
    }),
  ];

  paint();
  load();
  return () => { alive = false; if (auto) auto.stop = true; offs.forEach((f) => f()); };
}
