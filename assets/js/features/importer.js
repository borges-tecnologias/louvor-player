// Enviar músicas (arquivos) e importar do YouTube.
import { html, icon, on, $ } from '../lib/dom.js';
import { api, upload } from '../lib/api.js';
import { state, upsertTrack, emit } from '../lib/store.js';
import { relativeDate } from '../lib/util.js';
import { sheet, toast, toastError, confirmDialog } from '../ui/feedback.js';
import { refreshPlaylists, queueEdit } from '../ui/actions.js';

const AUDIO = '.mp3,.m4a,.aac,.wav,.ogg,.oga,.flac,.webm,.opus,.wma,.mp4';

function selects() {
  const own = state.playlists.filter((p) => !p.is_smart);
  return html`
    <div class="form-row">
      <label class="field"><span>Categoria</span><select class="select" name="category_id">
        ${state.categories.map((c) => html`<option value="${c.id}" ${c.name === 'Indefinida' ? 'selected' : ''}>${c.name}</option>`)}
      </select></label>
      <label class="field"><span>Adicionar à playlist</span><select class="select" name="playlist_id">
        <option value="">— Nenhuma —</option>
        ${own.map((p) => html`<option value="${p.id}">${p.name}</option>`)}
      </select></label>
    </div>`;
}

/* --- Upload de arquivos --------------------------------------------------- */
export function openUpload(files = null) {
  let queue = [];
  const body = html`
    <form class="form" id="up-form">
      <label class="dropzone" data-drop>
        ${icon('cloud-upload')}
        <b>Escolha ou arraste arquivos de áudio</b>
        <small class="muted">MP3, M4A, WAV, OGG, FLAC… até ${'50 MB'} cada. O nome “Artista - Título” é reconhecido automaticamente.</small>
        <input type="file" accept="${AUDIO},audio/*" multiple hidden data-file>
      </label>
      <div class="stack-sm" data-list></div>
      ${selects()}
      <p class="muted" style="font-size:13px">${state.user?.is_admin ? 'Como administrador, suas músicas são publicadas imediatamente.' : 'Suas músicas ficam visíveis para todos após aprovação do administrador.'} O volume e os silêncios são analisados automaticamente.</p>
    </form>`;
  sheet({
    title: 'Enviar músicas',
    wide: true,
    body: String(body),
    foot: String(html`<button class="btn" data-close type="button">Fechar</button><button class="btn btn-primary" type="submit" form="up-form" data-go disabled>${icon('upload-file')}Enviar</button>`),
    onOpen: (d, close) => {
      const list = d.querySelector('[data-list]');
      const go = d.querySelector('[data-go]');
      const add = (fl) => {
        for (const f of fl) {
          if (!/\.(mp3|m4a|aac|wav|ogg|oga|flac|webm|opus|wma|mp4)$/i.test(f.name)) { toast(`Formato não suportado: ${f.name}`, 'warning'); continue; }
          const base = f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
          const [artist, title] = base.includes(' - ') ? base.split(' - ', 2).map((s) => s.trim()) : ['', base.trim()];
          queue.push({ file: f, title, artist, status: 'ready', p: 0 });
        }
        paint();
      };
      const paint = () => {
        list.innerHTML = String(html`${queue.map((q, i) => html`
          <div class="job" data-i="${i}">
            <div class="form-row" style="grid-template-columns:1fr 1fr auto;align-items:end">
              <label class="field"><span>Título</span><input class="input" data-k="title" value="${q.title}" ${q.status !== 'ready' ? 'disabled' : ''}></label>
              <label class="field"><span>Artista</span><input class="input" data-k="artist" value="${q.artist}" placeholder="Artista" ${q.status !== 'ready' ? 'disabled' : ''}></label>
              ${q.status === 'ready' ? html`<button class="icon-btn" data-rm type="button" aria-label="Remover">${icon('close')}</button>` : html`<span class="pill ${q.status === 'done' ? 'ok' : q.status === 'error' ? 'bad' : ''}">${q.status === 'done' ? 'Enviada' : q.status === 'error' ? 'Erro' : q.p >= 1 ? 'Analisando…' : `${Math.round(q.p * 100)}%`}</span>`}
            </div>
            <small class="muted ellipsis">${q.file.name} • ${(q.file.size / 1048576).toFixed(1)} MB${q.error ? html` — <span style="color:var(--danger)">${q.error}</span>` : ''}</small>
            ${q.status === 'sending' ? html`<div class="progress"><i style="--p:${Math.round(q.p * 100)}"></i></div>` : ''}
          </div>`)}`);
        go.disabled = !queue.some((q) => q.status === 'ready');
      };
      const drop = d.querySelector('[data-drop]');
      const input = d.querySelector('[data-file]');
      input.addEventListener('change', () => { add(input.files); input.value = ''; });
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); });
      on(list, 'input', '[data-k]', (e, inp) => { queue[Number(inp.closest('[data-i]').dataset.i)][inp.dataset.k] = inp.value; });
      on(list, 'click', '[data-rm]', (e, b) => { queue.splice(Number(b.closest('[data-i]').dataset.i), 1); paint(); });
      if (files) add(files);

      d.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const cat = d.querySelector('[name="category_id"]').value;
        const pl = d.querySelector('[name="playlist_id"]').value;
        go.disabled = true;
        let ok = 0;
        const added = [];
        for (const q of queue.filter((x) => x.status === 'ready')) {
          q.status = 'sending'; paint();
          const fd = new FormData();
          fd.append('audio', q.file);
          fd.append('title', q.title);
          fd.append('artist', q.artist);
          fd.append('category_id', cat);
          if (pl) fd.append('playlist_id', pl);
          try {
            const r = await upload('upload_track', fd, (p) => { q.p = p; const bar = list.querySelector(`[data-i="${queue.indexOf(q)}"] .progress i`); if (bar) bar.style.setProperty('--p', Math.round(p * 100)); });
            upsertTrack(r.data);
            if (r.data?.id) added.push(r.data.id);
            q.status = 'done'; ok++;
          } catch (err) {
            q.status = 'error'; q.error = err.message;
          }
          paint();
        }
        if (ok) {
          toast(`${ok} música(s) enviada(s)!`, 'success');
          if (pl) state.playlistTracks.delete(String(pl));
          refreshPlaylists();
        }
        if (queue.every((q) => q.status === 'done')) {
          // Tudo enviado: fecha e abre "Editar música" de cada uma, em sequência.
          setTimeout(() => { close(); if (added.length) setTimeout(() => queueEdit(added), 350); }, 700);
        } else if (added.length) queueEdit(added); // alguma falhou: mantém a lista aberta e edita as que foram

      });
    },
  });
}

/* --- YouTube --------------------------------------------------------------- */
const STATUS = { queued: 'Na fila', downloading: 'Baixando', converting: 'Convertendo', complete: 'Concluída', error: 'Erro' };
const ACTIVE = ['queued', 'downloading', 'converting'];
const isRunning = (j) => ACTIVE.includes(j.status) && !j.stale;

/* ---------------------------------------------------------------------------
 * Acompanhamento em segundo plano: continua mesmo com a janela fechada e,
 * quando uma importação termina, atualiza biblioteca, playlist e contadores.
 * ------------------------------------------------------------------------- */
const known = new Map(); // job_id -> último status visto
const subscribers = new Set();
let watchTimer = null;

async function onCompleted(j) {
  if (j.track_id) {
    try { upsertTrack(await api('track', { query: { id: j.track_id } })); } catch { /* ignore */ }
  }
  if (j.playlist_id) {
    state.playlistTracks.delete(String(j.playlist_id));
    emit('playlist:changed', j.playlist_id);
  }
  refreshPlaylists();
  toast(`“${j.title || 'Música'}” foi adicionada${j.playlist_id ? ' à playlist' : ' à biblioteca'}.`, 'success');
  if (j.track_id) queueEdit(j.track_id); // abre "Editar música" para conferir as informações
}

function ingest(jobs) {
  for (const j of jobs) {
    const before = known.get(j.job_id);
    if (before && ACTIVE.includes(before) && j.status === 'complete') onCompleted(j);
    known.set(j.job_id, j.status);
  }
}

async function tick() {
  let jobs;
  try { jobs = await api('youtube_jobs'); } catch { return schedule(6000); }
  if (!Array.isArray(jobs)) jobs = [];
  ingest(jobs);
  subscribers.forEach((fn) => fn(jobs));
  if (jobs.some(isRunning) || subscribers.size) schedule(jobs.some(isRunning) ? 2500 : 15000);
  else watchTimer = null;
}
function schedule(ms) {
  clearTimeout(watchTimer);
  watchTimer = setTimeout(tick, ms);
}
/** Começa (ou acelera) o acompanhamento das importações. */
export function watchImports() { schedule(0); }

/* ------------------------------------------------------------------------- */
export function openYouTube() {
  const body = html`
    <form class="form" id="yt-form">
      <label class="field"><span>Links do YouTube (um por linha)</span>
        <textarea class="textarea" name="urls" rows="4" placeholder="https://www.youtube.com/watch?v=...&#10;https://youtu.be/..." required></textarea>
        <small>Artista, título e capa são detectados automaticamente. Até 20 links por vez.</small>
      </label>
      ${selects()}
    </form>
    <div class="section" style="margin-top:22px">
      <div class="section-head">
        <h3>Importações recentes</h3>
        <div class="row" style="gap:4px">
          <button class="btn btn-ghost btn-sm" type="button" data-clear hidden>${icon('delete-sweep', 'sm')}Limpar recentes</button>
          <button class="icon-btn sm" type="button" data-refresh aria-label="Atualizar">${icon('refresh', 'sm')}</button>
        </div>
      </div>
      <div class="stack-sm" data-jobs><div class="skeleton" style="height:64px"></div></div>
    </div>`;
  sheet({
    title: 'Importar do YouTube',
    wide: true,
    body: String(body),
    foot: String(html`<button class="btn" data-close type="button">Fechar</button><button class="btn btn-primary" type="submit" form="yt-form">${icon('smart-display')}Importar</button>`),
    onOpen: (d) => {
      const jobsEl = d.querySelector('[data-jobs]');
      const clearBtn = d.querySelector('[data-clear]');
      let jobs = [];
      const openLogs = new Set();
      const leaving = new Set();
      const label = (j) => (j.stale ? 'Interrompida' : STATUS[j.status] || j.status);
      const ico = (j) => (j.status === 'complete' ? 'check-circle' : j.status === 'error' || j.stale ? 'error' : 'cloud-download');
      const paint = () => {
        const visible = jobs.filter((j) => !leaving.has(j.job_id));
        clearBtn.hidden = !visible.some((j) => !isRunning(j));
        jobsEl.innerHTML = visible.length ? String(html`${visible.map((j) => html`
          <div class="job ${j.status === 'complete' ? 'is-done' : ''} ${j.status === 'error' || j.stale ? 'is-error' : ''}" data-job="${j.job_id}">
            <div class="job-top">
              <span class="job-ico">${icon(ico(j))}</span>
              <div class="grow"><b>${j.title || j.url}</b><small>${j.artist ? `${j.artist} • ` : ''}${label(j)} • ${relativeDate(j.created_at)}</small></div>
              <button class="icon-btn sm" data-log type="button" title="Ver detalhes" aria-label="Ver detalhes">${icon('info', 'sm')}</button>
              ${isRunning(j) ? '' : html`<button class="job-x" data-del type="button" title="Remover do histórico" aria-label="Remover do histórico">${icon('close', 'xs')}</button>`}
            </div>
            ${isRunning(j) || j.status === 'error' ? html`<div class="progress ${j.status === 'error' ? 'err' : ''}"><i style="--p:${j.status === 'error' ? 100 : j.percent}"></i></div>` : ''}
            ${j.stale ? html`<small style="color:var(--danger)">O processamento parou de responder. Remova e importe de novo.</small>` : ''}
            ${j.error ? html`<small style="color:var(--danger)">${j.error}</small>` : ''}
            ${openLogs.has(j.job_id) ? html`<pre class="log" data-logbox>Carregando...</pre>` : ''}
          </div>`)}`) : String(html`<p class="muted">Nenhuma importação nos últimos 3 dias.</p>`);
        openLogs.forEach(loadLog);
      };
      const loadLog = async (id) => {
        try {
          const r = await api('youtube_job_log', { query: { job_id: id } });
          const box = jobsEl.querySelector(`[data-job="${id}"] [data-logbox]`);
          if (box) { box.textContent = r.log; box.scrollTop = box.scrollHeight; }
        } catch { /* ignore */ }
      };
      const sub = (list) => { jobs = list; paint(); };
      subscribers.add(sub);
      watchImports();
      d.addEventListener('close', () => subscribers.delete(sub)); // o acompanhamento continua em segundo plano
      d.querySelector('[data-refresh]').addEventListener('click', watchImports);
      on(jobsEl, 'click', '[data-log]', (e, b) => {
        const id = b.closest('[data-job]').dataset.job;
        openLogs.has(id) ? openLogs.delete(id) : openLogs.add(id);
        paint();
      });
      on(jobsEl, 'click', '[data-del]', async (e, b) => {
        const row = b.closest('[data-job]');
        const id = row.dataset.job;
        row.classList.add('is-leaving');
        try {
          await api('youtube_job_delete', { body: { job_id: id } });
          await new Promise((r) => setTimeout(r, 220));
          leaving.add(id);
          jobs = jobs.filter((j) => j.job_id !== id);
          known.delete(id);
          paint();
        } catch (err) { row.classList.remove('is-leaving'); toastError(err); }
      });
      clearBtn.addEventListener('click', async () => {
        const n = jobs.filter((j) => !isRunning(j)).length;
        if (!await confirmDialog(`Remover ${n === 1 ? 'a importação concluída ou com erro' : `as ${n} importações concluídas, com erro ou interrompidas`} do histórico? As músicas importadas continuam na biblioteca.`, { title: 'Limpar recentes', ok: 'Limpar' })) return;
        try {
          const r = await api('youtube_jobs_clear', { body: {}, full: true });
          jobsEl.querySelectorAll('.job').forEach((el) => { if (el.querySelector('[data-del]')) el.classList.add('is-leaving'); });
          await new Promise((res) => setTimeout(res, 220));
          jobs = jobs.filter((j) => isRunning(j));
          paint();
          toast(r.message, 'success');
        } catch (err) { toastError(err); }
      });
      d.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const urls = e.target.urls.value.split(/\s+/).map((x) => x.trim()).filter(Boolean);
        const btn = $('[form="yt-form"]', d);
        btn.disabled = true;
        try {
          const r = await api('youtube_import', { body: { urls, category_id: Number(e.target.category_id.value) || null, playlist_id: Number(e.target.playlist_id.value) || null }, full: true });
          toast(`${r.message} Você pode fechar esta janela: avisaremos quando terminar.`, 'success');
          for (const j of r.data.jobs || []) known.set(j.job_id, 'queued');
          e.target.urls.value = '';
          watchImports();
        } catch (err) { toastError(err); } finally { btn.disabled = false; }
      });
    },
  });
}
