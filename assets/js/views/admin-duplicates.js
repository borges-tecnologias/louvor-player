/**
 * Administração → Duplicadas.
 * Agrupa músicas repetidas (mesmo título e artista, ou arquivo MP3 idêntico; ou só mesmo título)
 * e permite ouvir, baixar e excluir cada cópia.
 */
import { html, icon, raw, on } from '../lib/dom.js';
import { state, removeTrack, listen, emit } from '../lib/store.js';
import { api, downloadUrl } from '../lib/api.js';
import { art, fmtTime, plural, relativeDate } from '../lib/util.js';
import { toast, toastError, confirmDialog, busy } from '../ui/feedback.js';
import { player } from '../player/player.js';

const MODES = [['artist', 'Mesmo título e artista'], ['title', 'Mesmo título (qualquer artista)']];
const VIS = { 0: ['Pendente', 'warn'], 2: ['Privada', 'bad'] };
const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function duplicatesPanel(el) {
  let mode = 'artist';
  let data = null;
  let alive = true;

  // A música precisa estar no estado para o player principal; só entra na Biblioteca se o admin a veria lá.
  const sync = (t) => {
    const prev = state.tracks.get(t.id);
    state.tracks.set(t.id, { ...prev, ...t, _nt: undefined, _na: undefined, _nx: undefined, _pal: undefined });
    const inLib = t.visibilidade === 1 || t.owner_id === state.user?.id;
    const has = state.order.includes(t.id);
    if (inLib && !has) state.order.push(t.id);
    if (!inLib && has) state.order = state.order.filter((x) => x !== t.id);
  };
  const isPlaying = (id) => player.currentId === id && (player.playing || (player.loading && player.wantsPlay));

  const load = async () => {
    data = null;
    paint();
    try { data = await api('admin_duplicates', { query: { mode } }); } catch (e) {
      if (alive) el.innerHTML = String(html`<div class="empty">${icon('error')}<h3>Erro ao carregar</h3><p>${e.message}</p></div>`);
      return;
    }
    paint();
  };

  const row = (t) => {
    const playing = isPlaying(t.id);
    const current = player.currentId === t.id;
    const [vis, cls] = VIS[t.visibilidade] || [];
    return html`<div class="track dup-row ${current ? 'is-current' : ''}" data-id="${t.id}">
      <div class="dup-art">${art(t)}</div>
      <div class="meta">
        <b class="t">${t.titulo}</b>
        <span class="a"><span>${t.artista}${t.album && t.album !== 'Álbum Desconhecido' && t.album !== 'Single' ? ` • ${t.album}` : ''}</span></span>
        <span class="dup-info">
          <span>${icon('schedule', 'xs')}${fmtTime(t.duracao)}</span>
          <span>${t.missing ? html`<b class="dup-missing">arquivo não encontrado</b>` : fmtSize(t.size_bytes)}</span>
          <span>${icon('play-arrow', 'xs')}${plural(t.play_count, 'reprodução', 'reproduções')}</span>
          ${t.uploader ? html`<span>${icon('person', 'xs')}${t.uploader}</span>` : ''}
          <span title="${t.uploaded_at || ''}">${relativeDate(t.uploaded_at)}</span>
          ${t.cover_art ? '' : html`<span class="pill">Sem capa</span>`}
          ${t.tem_letra ? html`<span class="pill ok">Com letra</span>` : html`<span class="pill">Sem letra</span>`}
          ${vis ? html`<span class="pill ${cls}">${vis}</span>` : ''}
        </span>
      </div>
      <div class="end dup-actions">
        <button class="btn btn-sm ${playing ? 'btn-primary' : ''}" data-d="play" type="button" ${raw(t.missing ? 'disabled' : '')}>${icon(playing ? 'pause-fill' : 'play-arrow-fill', 'sm')}<span>${playing ? 'Pausar' : 'Play'}</span></button>
        <a class="btn btn-sm" href="${downloadUrl(t.id, `${t.artista} - ${t.titulo}.mp3`)}" data-d="download" ${raw(t.missing ? 'hidden' : '')}>${icon('download', 'sm')}<span>Baixar</span></a>
        <button class="btn btn-sm dup-del" data-d="delete" type="button">${icon('delete', 'sm')}<span>Excluir</span></button>
      </div>
    </div>`;
  };

  const paint = () => {
    if (!alive) return;
    const groups = data?.groups || [];
    const copies = groups.reduce((n, g) => n + g.tracks.length - 1, 0);
    el.innerHTML = String(html`
      <div class="media-tools">
        <div class="seg seg-sm" role="tablist">${MODES.map(([k, label]) => html`<button type="button" role="tab" data-mode="${k}" aria-selected="${mode === k}">${label}</button>`)}</div>
        <p class="muted dup-help">${mode === 'artist'
          ? 'Mostra músicas com o mesmo título e o mesmo artista (sem diferenciar acentos e maiúsculas) e arquivos MP3 idênticos.'
          : 'Mostra músicas com o mesmo título, mesmo de artistas diferentes. Podem ser outras versões: ouça antes de excluir.'}</p>
      </div>
      ${!data ? html`<div class="skeleton" style="height:200px"></div>`
        : groups.length ? html`
          <p class="dup-summary">${plural(groups.length, 'grupo', 'grupos')} • ${plural(copies, 'cópia a mais', 'cópias a mais')}</p>
          ${groups.map((g) => html`<section class="card dup-group">
            <header class="dup-head"><b>${g.title}</b>${g.artist ? html`<span class="muted"> — ${g.artist}</span>` : ''}<span class="pill">${g.reason}</span><span class="muted dup-count">${g.tracks.length} cópias</span></header>
            <div class="track-list">${g.tracks.map(row)}</div>
          </section>`)}`
        : html`<div class="empty">${icon('check-circle')}<h3>Nenhuma música duplicada</h3><p>${mode === 'artist' ? 'Experimente também “Mesmo título (qualquer artista)”.' : `Verificadas ${plural(data.total_songs, 'música', 'músicas')}.`}</p></div>`}`);
  };

  const offs = [
    on(el, 'click', '[data-mode]', (e, b) => { if (b.dataset.mode !== mode) { mode = b.dataset.mode; load(); } }),
    // Botões Play/Pausar acompanham o player principal.
    listen('player:state', paint),
    listen('player:track', paint),
    on(el, 'click', '[data-d]', async (e, b) => {
      const id = Number(b.closest('[data-id]').dataset.id);
      const group = data.groups.find((g) => g.tracks.some((t) => t.id === id));
      const t = group?.tracks.find((x) => x.id === id);
      if (!t) return;
      const act = b.dataset.d;
      if (act === 'download') { toast(`Baixando “${t.titulo}”...`); return; }
      if (act === 'play') {
        if (player.currentId === id) { player.toggle(); return; }
        // Toca no player principal (barra de progresso, tela de bloqueio...) com as cópias do grupo na fila,
        // para comparar uma com a outra usando Próxima/Anterior.
        group.tracks.forEach(sync);
        emit('library');
        const ids = group.tracks.map((x) => x.id);
        player.playList(ids, ids.indexOf(id), { type: 'admin', id: null, label: `Duplicadas: ${group.title}` }, { shuffle: false });
        return;
      }
      if (act === 'delete') {
        const others = group.tracks.length - 1;
        if (!(await confirmDialog(html`Excluir <b>${t.titulo}</b> — ${t.artista} permanentemente?<br><small class="muted">Enviada ${relativeDate(t.uploaded_at)}${t.uploader ? ` por ${t.uploader}` : ''} • ${fmtSize(t.size_bytes)}. ${others === 1 ? 'A outra cópia continua na biblioteca.' : `As outras ${others} cópias continuam na biblioteca.`}</small>`, { title: 'Excluir música', ok: 'Excluir', danger: true }))) return;
        await busy(b, async () => {
          try {
            await api('delete_song', { body: { song_id: id } });
            if (state.tracks.has(id)) removeTrack(id);
            state.playlistTracks?.clear?.();
            group.tracks = group.tracks.filter((x) => x.id !== id);
            if (group.tracks.length < 2) data.groups = data.groups.filter((g) => g !== group);
            toast('Música excluída.', 'success');
          } catch (err) { toastError(err); }
        });
        paint();
      }
    }),
  ];

  load();
  return () => { alive = false; offs.forEach((f) => f()); };
}
