import { html, icon, raw, on, formData } from '../lib/dom.js';
import { state, upsertTrack, setTracks, listen, emit } from '../lib/store.js';
import { api, upload as uploadReq, downloadUrl } from '../lib/api.js';
import { art, palette, plural, fmtTime, relativeDate, initials, fmtMinutes } from '../lib/util.js';

/* ---------------------------------------------------------------------------
 * Backup: arquivos do player + banco de dados, até 10 cópias.
 * ------------------------------------------------------------------------- */
const fmtSize = (b) => (b >= 1073741824 ? `${(b / 1073741824).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} GB` : b >= 1048576 ? `${Math.round(b / 1048576)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtWhen = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtSecs = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);

function backupPanel(el) {
  let info = null;
  let timer = null;
  let alive = true;
  let upload = null;
  const seenKey = () => { try { return localStorage.getItem('ibmp3.restoreSeen'); } catch { return null; } };
  const markSeen = () => { try { localStorage.setItem('ibmp3.restoreSeen', info.restore?.finished_at || ''); } catch { /* ignore */ } };
  const busy = () => !!(info?.running || info?.restore?.status === 'running' || upload);

  // Erro de permissão: botão para corrigir e, se o PHP não conseguir, o comando para o Terminal do aaPanel.
  const cmdBox = (cmd) => html`<div class="perm-cmd">
      <small>No <b>Terminal do seu sistema</b>, cole o comando abaixo e pressione Enter:</small>
      <div class="perm-cmd-row"><code>${cmd}</code><button class="btn btn-sm" type="button" data-bk="copy-cmd" data-cmd="${cmd}">${icon('content-copy', 'sm')}Copiar</button></div>
    </div>`;
  const permissionBox = (msg, data, showCmd = false) => html`
    <section class="card perm-box">
      <div class="perm-ico">${icon('lock')}</div>
      <div class="perm-txt">
        <h3>Permissão de pastas</h3>
        <p>${msg}</p>
        ${data.fixed?.length ? html`<p class="muted">Corrigido: ${data.fixed.join(', ')}.</p>` : ''}
        ${showCmd ? cmdBox(data.command) : ''}
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-primary" type="button" data-bk="fix-perm">${icon('build', 'sm')}Corrigir permissão</button>
          ${showCmd ? html`<button class="btn" type="button" data-bk="retry">${icon('refresh', 'sm')}Tentar de novo</button>` : ''}
        </div>
      </div>
    </section>`;
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-bk="fix-perm"], [data-bk="retry"], [data-bk="copy-cmd"]');
    if (!b) return;
    if (b.dataset.bk === 'copy-cmd') {
      try { await navigator.clipboard.writeText(b.dataset.cmd); toast('Comando copiado.', 'success'); } catch { toast('Selecione o comando e copie manualmente.', 'warning'); }
      return;
    }
    if (b.dataset.bk === 'retry') { el.innerHTML = '<div class="skeleton" style="height:200px"></div>'; load(); return; }
    b.disabled = true;
    try {
      const r = await api('backup_fix_permissions', { body: {}, full: true });
      toast(r.message, 'success');
      load();
    } catch (err) {
      b.disabled = false;
      if (err.data?.permission) el.innerHTML = String(permissionBox(err.message, err.data, true));
      else toastError(err);
    }
  });

  const restorePanel = (rs) => {
    if (rs.status === 'running') {
      return html`<div class="bk-progress bk-restoring">
        <div class="row" style="justify-content:space-between"><b>${icon('history', 'sm')} ${rs.step || 'Restaurando...'}</b><span class="tabular">${rs.percent}%</span></div>
        <div class="progress"><i style="--p:${rs.percent}"></i></div>
        <small class="muted">Restaurando o backup de ${fmtWhen(rs.backup_created_at)}. Não feche esta página; ao terminar, será preciso entrar novamente.</small>
      </div>`;
    }
    if (rs.status === 'done') {
      return html`<div class="bk-result ok">
        ${icon('check-circle')}<div><b>Restauração concluída</b>
        <small>Backup de ${fmtWhen(rs.backup_created_at)} restaurado: ${plural(rs.files || 0, 'arquivo', 'arquivos')}${rs.removed ? `, ${rs.removed} removidos` : ''}. O estado anterior foi guardado como backup automático.</small>
        ${(rs.warnings || []).map((w) => html`<small style="color:var(--warning,oklch(0.8 0.14 75))">${w}</small>`)}</div>
        <button class="btn btn-sm btn-primary" data-bk="reload" type="button">Recarregar o app</button></div>`;
    }
    return html`<div class="bk-result bad">${icon('error')}<div><b>A restauração falhou</b><small>${rs.error}</small>${rs.command ? cmdBox(rs.command) : ''}</div><button class="btn btn-sm" data-bk="restore-ok" type="button">Entendi</button></div>`;
  };

  const restoreFlow = async (id) => {
    const bk = info.backups.find((x) => x.id === id);
    const typed = await promptDialog({
      title: 'Restaurar backup',
      label: `Isto SUBSTITUI todos os arquivos (músicas, capas, código) e o banco de dados pelo backup de ${fmtWhen(bk.created_at)}.${bk.version && bk.version_cmp !== 0 ? ` Atenção: o backup é da versão ${bk.version} e a instalada é a ${document.documentElement.dataset.version}; o player voltará a ser ${bk.version_old ? 'a versão de antes da 1.0.0' : bk.version_cmp < 0 ? 'a versão anterior' : 'a versão mais nova'}.` : ''} Antes, uma cópia do estado atual é salva automaticamente. Para confirmar, digite RESTAURAR:`,
      placeholder: 'RESTAURAR',
      ok: 'Restaurar agora',
    });
    if (typed == null) return;
    if (typed.trim().toUpperCase() !== 'RESTAURAR') { toast('Restauração cancelada: confirmação incorreta.', 'warning'); return; }
    try {
      await api('backup_restore', { body: { id, confirm: 'RESTAURAR' } });
      toast('Restauração iniciada. Acompanhe o progresso aqui.', 'success');
      load();
    } catch (err) { toastError(err); }
  };

  const sendFile = async (file) => {
    if (!/\.zip$/i.test(file.name)) { toast('Escolha um arquivo .zip de backup.', 'warning'); return; }
    if (!(await confirmDialog(html`Enviar <b>${file.name}</b> (${fmtSize(file.size)}) para o servidor? Depois de enviado, ele aparece na lista e você escolhe <b>Restaurar</b>.`, { title: 'Restaurar do computador', ok: 'Enviar' }))) return;
    const uid = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const size = info.chunk_size || 8 * 1048576;
    upload = { name: file.name, size: file.size, sent: 0, pct: 0 };
    paint();
    try {
      let offset = 0;
      while (offset < file.size) {
        const end = Math.min(file.size, offset + size);
        const fd = new FormData();
        fd.append('upload_id', uid);
        fd.append('offset', String(offset));
        fd.append('name', file.name);
        if (end >= file.size) fd.append('final', '1');
        fd.append('chunk', file.slice(offset, end), 'part');
        let r;
        for (let attempt = 0; ; attempt++) {
          try {
            r = await uploadReq('backup_upload', fd, (p) => {
              upload.sent = offset + (end - offset) * p;
              upload.pct = Math.min(99, Math.floor((upload.sent / file.size) * 100));
              const bar = el.querySelector('.bk-progress .progress i');
              if (bar) bar.style.setProperty('--p', upload.pct);
              const pc = el.querySelector('.bk-progress .tabular');
              if (pc) pc.textContent = `${upload.pct}%`;
            });
            break;
          } catch (err) {
            if (attempt >= 3 || err.status === 422) throw err;
            await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
          }
        }
        offset = end;
        if (end >= file.size) toast(r.message, 'success');
      }
    } catch (err) { toastError(err); }
    upload = null;
    load();
  };
  el.addEventListener('change', (e) => { if (e.target.matches('[data-bk-upload]') && e.target.files[0]) { sendFile(e.target.files[0]); e.target.value = ''; } });

  // Versão do Louvor Player guardada no backup, comparada com a instalada.
  const appVer = document.documentElement.dataset.version;
  const verBadge = (b) => {
    if (!b.version) return b.status === 'done' ? html`<span class="pill" title="Não foi possível identificar a versão deste backup">Versão desconhecida</span>` : '';
    const [cls, txt, tip] = b.version_old ? ['warn', 'anterior à 1.0.0', `Backup de antes do lançamento da 1.0.0 (numeração antiga ${b.version}); a instalada é a ${appVer}`]
      : b.version_cmp < 0 ? ['warn', 'versão anterior', `Backup de uma versão anterior à instalada (${appVer})`]
      : b.version_cmp > 0 ? ['bad', 'versão mais nova', `Backup de uma versão mais nova que a instalada (${appVer})`]
      : ['ok', 'mesma versão', `Mesma versão instalada (${appVer})`];
    return html`<span class="pill ${cls} bk-ver" title="${tip}">${icon('info', 'xs')}v${b.version} • ${txt}</span>`;
  };

  const card = (b, i) => {
    const err = b.status === 'error';
    return html`<article class="bk-card ${err ? 'is-error' : ''} ${i === 0 && !err ? 'is-latest' : ''}" data-bk-id="${b.id}">
      <div class="bk-ico">${icon(err ? 'error' : 'folder-zip')}</div>
      <div class="bk-main">
        <div class="bk-title"><b>${fmtWhen(b.created_at)}</b>${err ? '' : verBadge(b)}${i === 0 && !err ? html`<span class="pill ok">Mais recente</span>` : ''}${err ? html`<span class="pill bad">Falhou</span>` : ''}</div>
        <p class="bk-desc">${b.note || (err ? b.error : 'Backup completo: arquivos do player e banco de dados.')}</p>
        ${err && b.note ? html`<p class="bk-desc" style="color:var(--danger)">${b.error}</p>` : ''}
        <div class="bk-meta">
          ${err ? '' : html`<span>${icon('folder-zip', 'xs')}${fmtSize(b.size)}</span>${b.songs ? html`<span>${icon('library-music', 'xs')}${plural(b.songs, 'música', 'músicas')}</span>` : ''}${b.tables ? html`<span>${icon('database', 'xs')}${b.tables} tabelas • ${fmtSize(b.db_size)}</span>` : ''}<span>${plural(b.files, 'arquivo', 'arquivos')}</span>`}
          ${b.created_by ? html`<span>${icon('person', 'xs')}${b.created_by}</span>` : ''}
          ${b.duration != null && !err ? html`<span>${icon('schedule', 'xs')}${fmtSecs(b.duration)}</span>` : ''}
          <span class="muted">${relativeDate(b.created_at)}</span>
        </div>
      </div>
      <div class="bk-actions">
        ${err ? '' : html`<a class="btn btn-sm btn-primary" href="${downloadBackupUrl(b.id)}" download="${b.filename}">${icon('download', 'sm')}Download</a>`}
        ${err ? '' : html`<button class="btn btn-sm bk-restore" data-bk="restore" type="button" ${raw(busy() ? 'disabled' : '')}>${icon('history', 'sm')}Restaurar</button>`}
        <button class="btn btn-sm bk-del" data-bk="delete" type="button">${icon('delete', 'sm')}Excluir</button>
      </div>
    </article>`;
  };

  const paint = () => {
    if (!alive) return;
    if (!info) { el.innerHTML = '<div class="skeleton" style="height:260px"></div>'; return; }
    const done = info.backups.filter((b) => b.status === 'done');
    const r = info.running;
    const rs = info.restore;
    const focused = document.activeElement?.matches?.('[data-bk-note]');
    const note = el.querySelector('[data-bk-note]')?.value ?? '';
    el.innerHTML = String(html`
      <section class="card bk-hero">
        <div class="bk-hero-ico">${icon('backup')}</div>
        <div class="bk-hero-txt">
          <h2>Backup completo</h2>
          <p>Gera um arquivo ZIP com <b>todos os arquivos do player</b> (músicas, capas, avatares, código e configurações) e o <b>banco de dados</b>. Ficam guardados até <b>${info.limit} backups</b>: ao passar disso, o mais antigo é apagado automaticamente.</p>
          <div class="bk-stats">
            <span>${icon('folder-zip', 'xs')}${done.length} de ${info.limit} guardados</span>
            <span>${icon('database', 'xs')}${fmtSize(info.used)} em uso</span>
            <span>${icon('cloud-done', 'xs')}${fmtSize(info.disk_free)} livres no servidor</span>
          </div>
        </div>
        ${rs && (rs.status === 'running' || (rs.finished_at && seenKey() !== rs.finished_at && Date.now() - Date.parse(rs.finished_at) < 86400000)) ? restorePanel(rs) : ''}
        ${upload ? html`
          <div class="bk-progress">
            <div class="row" style="justify-content:space-between"><b>Enviando ${upload.name}...</b><span class="tabular">${upload.pct}%</span></div>
            <div class="progress"><i style="--p:${upload.pct}"></i></div>
            <small class="muted">${fmtSize(upload.sent)} de ${fmtSize(upload.size)} — não feche esta página.</small>
          </div>` : ''}
        ${r ? html`
          <div class="bk-progress">
            <div class="row" style="justify-content:space-between"><b>${r.step || 'Fazendo backup...'}</b><span class="tabular">${r.percent}%</span></div>
            <div class="progress"><i style="--p:${r.percent}"></i></div>
            <small class="muted">Pode continuar usando o app; o backup roda no servidor.</small>
          </div>`
        : html`
          <form class="bk-form" data-bk-form>
            <input class="input" data-bk-note maxlength="200" placeholder="Descrição (opcional) — ex.: antes de atualizar o servidor" value="${note}">
            <button class="btn btn-primary" type="submit" ${raw(busy() ? 'disabled' : '')}>${icon('backup')}Fazer backup agora</button>
            <label class="btn ${busy() ? 'is-disabled' : ''}" title="Envie um backup .zip feito por este app (de outro servidor, por exemplo)">${icon('cloud-upload')}Restaurar do computador<input type="file" accept=".zip,application/zip" hidden data-bk-upload ${raw(busy() ? 'disabled' : '')}></label>
          </form>`}
      </section>
      <div class="section-head" style="margin-top:22px"><h3>Backups guardados</h3><span class="muted">${done.length}/${info.limit}</span></div>
      ${info.backups.filter((b) => b.status !== 'running').length
        ? html`<div class="bk-list">${info.backups.filter((b) => b.status !== 'running').map(card)}</div>`
        : html`<div class="empty">${icon('backup')}<h3>Nenhum backup ainda</h3><p>Faça o primeiro backup para guardar uma cópia segura de tudo.</p></div>`}`);
    if (focused) el.querySelector('[data-bk-note]')?.focus();
  };

  const load = async () => {
    try {
      info = await api('backup_list');
      if (!info || !Array.isArray(info.backups)) throw new Error('O servidor não respondeu a lista de backups. Atualize os arquivos do servidor e tente de novo.');
    } catch (e) {
      if (!alive) return;
      el.innerHTML = String(e.data?.permission ? permissionBox(e.message, e.data) : html`<div class="empty">${icon('error')}<h3>Erro ao carregar</h3><p>${e.message}</p></div>`);
      return;
    }
    paint();
    clearTimeout(timer);
    if ((info.running || info.restore?.status === 'running') && alive) timer = setTimeout(load, 1500);
  };

  el.addEventListener('submit', async (e) => {
    if (!e.target.matches('[data-bk-form]')) return;
    e.preventDefault();
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      const r = await api('backup_create', { body: { note: e.target.querySelector('[data-bk-note]').value }, full: true });
      toast(r.message, 'success');
      const prevIds = new Set(info.backups.map((b) => b.id));
      await load();
      watchDone(r.data.id, prevIds);
    } catch (err) { btn.disabled = false; toastError(err); }
  });

  // Avisa quando terminar (mesmo se o admin trocar de aba dentro do painel).
  const watchDone = (id) => {
    const tick = async () => {
      try {
        const s = await api('backup_status', { query: { id } });
        if (s.status === 'running') return setTimeout(tick, 2500);
        if (s.status === 'done') toast(`Backup concluído: ${fmtSize(s.size)}.`, 'success');
        else toast(`O backup falhou: ${s.error || 'erro desconhecido'}`, 'error');
        if (alive) load();
      } catch { /* ignore */ }
    };
    setTimeout(tick, 2500);
  };

  el.addEventListener('click', async (e) => {
    const rb = e.target.closest('[data-bk="restore"]');
    if (rb) { restoreFlow(rb.closest('[data-bk-id]').dataset.bkId); return; }
    if (e.target.closest('[data-bk="restore-ok"]')) { markSeen(); paint(); return; }
    if (e.target.closest('[data-bk="reload"]')) { markSeen(); location.reload(); return; }
    const b = e.target.closest('[data-bk="delete"]');
    if (!b) return;
    const id = b.closest('[data-bk-id]').dataset.bkId;
    const bk = info.backups.find((x) => x.id === id);
    if (!(await confirmDialog(html`Excluir o backup de <b>${fmtWhen(bk.created_at)}</b>${bk.size ? ` (${fmtSize(bk.size)})` : ''}? Essa ação não pode ser desfeita.`, { title: 'Excluir backup', ok: 'Excluir', danger: true }))) return;
    const cardEl = b.closest('.bk-card');
    cardEl.classList.add('is-leaving');
    try {
      await api('backup_delete', { body: { id } });
      toast('Backup excluído.', 'success');
      setTimeout(load, 220);
    } catch (err) { cardEl.classList.remove('is-leaving'); toastError(err); }
  });

  paint();
  load();
  return () => { alive = false; clearTimeout(timer); };
}
const downloadBackupUrl = (id) => `api.php?action=backup_download&id=${encodeURIComponent(id)}`;

/* ---------------------------------------------------------------------------
 * Músicas enviadas por um usuário: tocar, baixar, aprovar ou desaprovar
 * (volta para "Aprovações").
 * ------------------------------------------------------------------------- */
function userSongs(user, reload) {
  let list = null;
  let filter = 'all';
  const ctx = { type: 'user', id: user.user_id, label: `Enviadas por ${user.nome}` };
  const FILTERS = [['all', 'Todas'], [1, 'Públicas'], [0, 'Pendentes'], [2, 'Privadas']];

  // A música precisa estar no estado para o player; só entra na Biblioteca se o admin a veria lá.
  const sync = (t) => {
    const prev = state.tracks.get(t.id);
    state.tracks.set(t.id, { ...prev, ...t, _nt: undefined, _na: undefined, _nx: undefined, _pal: undefined });
    const inLib = t.visibilidade === 1 || t.owner_id === state.user?.id;
    const has = state.order.includes(t.id);
    if (inLib && !has) state.order.push(t.id);
    if (!inLib && has) state.order = state.order.filter((x) => x !== t.id);
    emit('library');
  };

  const row = (t) => {
    const cur = player.currentId === t.id;
    const [label, cls] = VIS[t.visibilidade] || ['?', ''];
    return html`<div class="track us-row ${cur ? 'is-current' : ''}" data-song="${t.id}">
      <button class="us-play" data-us="play" type="button" aria-label="${cur && player.playing ? 'Pausar' : 'Tocar'}">${art(t)}<span class="us-ico">${icon(cur && player.playing ? 'pause-fill' : 'play-arrow-fill')}</span></button>
      <div class="meta"><b class="t">${t.titulo}</b><span class="a"><span class="pill ${cls}" style="padding:0 8px">${label}</span><span>${t.artista} • ${relativeDate(t.uploaded_at)}${t.duracao ? ` • ${fmtTime(t.duracao)}` : ''} • ${plural(t.play_count, 'play', 'plays')}</span></span></div>
      <div class="end" style="gap:4px">
        <button class="icon-btn sm" data-us="download" type="button" title="Baixar MP3" aria-label="Baixar MP3">${icon('download', 'sm')}</button>
        ${t.visibilidade === 1
          ? html`<button class="btn btn-sm us-unapprove" data-us="vis" data-vis="0" type="button" title="Tira da biblioteca pública e volta para Aprovações">${icon('visibility-off', 'sm')}Desaprovar</button>`
          : html`<button class="btn btn-sm btn-primary" data-us="vis" data-vis="1" type="button">${icon('check', 'sm')}Aprovar</button>`}
      </div></div>`;
  };

  const s = sheet({
    title: `Músicas de ${user.nome}`,
    wide: true,
    body: '<div data-us-body><div class="skeleton" style="height:240px"></div></div>',
    foot: String(html`<button class="btn" data-close type="button">Fechar</button><button class="btn btn-primary" data-us="play-all" type="button" disabled>${icon('play-arrow-fill')}Tocar todas</button>`),
    onOpen: (d) => {
      const body = d.querySelector('[data-us-body]');
      const shown = () => (list || []).filter((t) => filter === 'all' || t.visibilidade === filter);
      const paint = () => {
        if (!list) return;
        const count = (v) => list.filter((t) => v === 'all' || t.visibilidade === v).length;
        d.querySelector('[data-us="play-all"]').disabled = !shown().length;
        body.innerHTML = String(html`
          <div class="chips us-chips">${FILTERS.map(([v, l]) => html`<button class="chip" type="button" data-f="${v}" aria-pressed="${filter === v}" ${raw(count(v) || v === 'all' ? '' : 'disabled')}>${l} <span class="muted">${count(v)}</span></button>`)}</div>
          ${shown().length ? html`<div class="track-list">${shown().map(row)}</div>` : html`<div class="empty">${icon('library-music')}<p>Nenhuma música aqui.</p></div>`}`);
      };
      api('get_songs_by_user', { query: { user_id: user.user_id } })
        .then((r) => { list = Array.isArray(r) ? r : []; list.forEach(sync); paint(); })
        .catch((err) => { body.innerHTML = ''; toastError(err); });

      body.addEventListener('click', async (e) => {
        const f = e.target.closest('[data-f]');
        if (f) { filter = f.dataset.f === 'all' ? 'all' : Number(f.dataset.f); paint(); return; }
        const b = e.target.closest('[data-us]');
        if (!b) return;
        const id = Number(b.closest('[data-song]')?.dataset.song);
        const t = list.find((x) => x.id === id);
        if (b.dataset.us === 'play') {
          if (player.currentId === id) player.toggle();
          else { const ids = shown().map((x) => x.id); player.playList(ids, ids.indexOf(id), ctx, { shuffle: false }); }
        } else if (b.dataset.us === 'download') {
          downloadTrack(t);
        } else if (b.dataset.us === 'vis') {
          const status = Number(b.dataset.vis);
          if (status === 0 && !(await confirmDialog(html`Desaprovar <b>${t.titulo}</b>? Ela sai da biblioteca pública e volta para <b>Aprovações</b>.`, { ok: 'Desaprovar' }))) return;
          b.disabled = true;
          try {
            const r = await api('update_song_visibility', { body: { song_id: id, status }, full: true });
            t.visibilidade = status;
            sync(t);
            paint();
            toast(status === 0 ? 'Música enviada de volta para Aprovações.' : r.message, 'success');
            reload?.();
          } catch (err) { b.disabled = false; toastError(err); }
        }
      });
      d.querySelector('[data-us="play-all"]').addEventListener('click', () => player.playList(shown().map((x) => x.id), 0, ctx, { shuffle: false }));
      const offs = [listen('player:track', paint), listen('player:state', paint)];
      d.addEventListener('close', () => offs.forEach((o) => o()));
    },
  });
  return s.done;
}

/** Completa as últimas 12 semanas (segunda a domingo), inclusive as sem envios. */
function last12Weeks(rows) {
  const map = new Map(rows.map((r) => [r.week_start, r.count]));
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const out = [];
  for (let i = 11; i >= 0; i--) {
    const w = new Date(d);
    w.setDate(d.getDate() - i * 7);
    const key = `${w.getFullYear()}-${String(w.getMonth() + 1).padStart(2, '0')}-${String(w.getDate()).padStart(2, '0')}`;
    out.push({ week_start: key, count: map.get(key) || 0 });
  }
  return out;
}
import { sheet, toast, toastError, confirmDialog, promptDialog, busy as busyBtn } from '../ui/feedback.js';
import { player } from '../player/player.js';
import { downloadTrack } from '../ui/actions.js';
import { mediaPanel } from './admin-media.js';
import { duplicatesPanel } from './admin-duplicates.js';
import { updatePanel } from './admin-update.js';
import { settingsPanel } from './admin-settings.js';

const VIS = { 0: ['Pendente', 'warn'], 1: ['Pública', 'ok'], 2: ['Privada', 'bad'] };

export default {
  title: 'Administração',
  render(root) {
    if (!state.isRealAdmin) {
      root.innerHTML = String(html`<div class="empty">${icon('lock')}<h3>Acesso restrito</h3><p>Somente administradores.</p></div>`);
      return () => {};
    }
    let tab = 'overview';
    let data = null;
    let preview = null;
    let bkCleanup = null;

    const load = async () => {
      try { data = await api('admin_dashboard'); paint(); } catch (e) {
        root.querySelector('[data-body]').innerHTML = String(html`<div class="empty">${icon('error')}<h3>Erro ao carregar</h3><p>${e.message}</p></div>`);
      }
    };

    const overview = () => {
      const i = data.insights;
      const weeks = last12Weeks(i.uploads_per_week);
      const maxW = Math.max(1, ...weeks.map((w) => w.count));
      const maxP = Math.max(1, ...i.top_tracks.map((t) => t.play_count));
      return html`
        <div class="kpis">
          <div class="kpi"><small>${icon('library-music')} Músicas</small><b>${data.totals.songs}</b><span>${i.library_hours.toLocaleString('pt-BR')} h de louvor • ${(i.storage_mb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB</span></div>
          <div class="kpi"><small>${icon('person')} Usuários</small><b>${data.totals.users}</b><span>${data.users.filter((u) => u.is_admin).length} administradores</span></div>
          <div class="kpi"><small>${icon('play-arrow')} Reproduções</small><b>${i.total_plays.toLocaleString('pt-BR')}</b><span>${i.new_last_30_days} músicas novas em 30 dias</span></div>
          <div class="kpi"><small>${icon('self-improvement')} Oração (30 d)</small><b>${fmtMinutes(i.prayer_minutes_30d)}</b><span>${plural(i.prayer_people_30d, 'pessoa', 'pessoas')} orando</span></div>
          <div class="kpi" style="${data.totals.pending ? 'border-color:oklch(0.82 0.15 80 / .45)' : ''}"><small>${icon('pending-actions')} Pendentes</small><b>${data.totals.pending}</b><span>${data.totals.private} privadas</span></div>
        </div>
        <div class="grid-2 mt-2">
          <div class="card"><div class="card-title">${icon('cloud-upload', 'sm')} Envios por semana (12 semanas)</div>
            ${weeks.some((w) => w.count) ? html`<div class="bars">${weeks.map((w, k) => html`<div class="bar ${k === weeks.length - 1 ? 'today' : ''}" style="--f:${(w.count / maxW).toFixed(3)}" title="Semana de ${new Date(`${w.week_start}T12:00`).toLocaleDateString('pt-BR')}"><span class="val">${w.count || ''}</span><div class="col"></div><label>${k % 2 ? '' : new Date(`${w.week_start}T12:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</label></div>`)}</div>` : html`<p class="muted">Nenhum envio recente.</p>`}
          </div>
          <div class="card"><div class="card-title">${icon('local-fire-department', 'sm')} Mais tocadas</div>
            <div class="stack-sm">${i.top_tracks.map((t) => html`<div class="hbar" style="--v:${Math.round((t.play_count / maxP) * 100)}%"><span class="ellipsis"><b>${t.titulo}</b> <span class="muted">— ${t.artista}</span></span><span class="tabular muted">${t.play_count}</span><div class="track-bar"><i></i></div></div>`)}</div>
          </div>
        </div>`;
    };

    const songs = () => data.pending_songs.length ? html`
      <div class="track-list">${data.pending_songs.map((s) => {
        const p = palette(s.artwork_seed);
        const [label, cls] = VIS[s.visibility_status] || ['?', ''];
        return html`<div class="track" style="grid-template-columns:48px minmax(0,1fr) auto;cursor:default" data-song="${s.id}">
          <button class="art" style="--h1:${p.h1};--h2:${p.h2};--x1:${p.x1}%;--y1:${p.y1}%;--x2:${p.x2}%;--y2:${p.y2}%;width:48px;display:grid;place-items:center;color:#fff" data-a="preview" type="button" aria-label="Ouvir prévia">${icon(preview?.id === s.id && !preview.audio.paused ? 'pause-fill' : 'play-arrow-fill')}</button>
          <div class="meta"><b class="t">${s.titulo}</b><span class="a"><span class="pill ${cls}" style="padding:0 8px">${label}</span><span>${s.artista} • por ${s.uploader_name} • ${relativeDate(s.uploaded_at)}${s.duracao ? ` • ${fmtTime(s.duracao)}` : ''}</span></span></div>
          <div class="end" style="gap:4px">
            <button class="btn btn-sm btn-primary" data-vis="1" type="button">${icon('check')}Aprovar</button>
            ${s.visibility_status !== 2 ? html`<button class="icon-btn sm" data-vis="2" type="button" title="Marcar como privada">${icon('visibility-off', 'sm')}</button>` : ''}
            <button class="icon-btn sm" data-a="del-song" type="button" title="Excluir">${icon('delete', 'sm')}</button>
          </div></div>`;
      })}</div>` : html`<div class="empty">${icon('check-circle')}<h3>Tudo em dia</h3><p>Nenhuma música aguardando aprovação.</p></div>`;

    const users = () => html`
      <div class="row" style="justify-content:flex-end;margin-bottom:12px"><button class="btn btn-primary" data-a="new-user" type="button">${icon('person-add')}Novo usuário</button></div>
      <div class="card table-wrap" style="padding:8px"><table class="table">
        <thead><tr><th>Usuário</th><th>Envios</th><th>Reproduções</th><th>Desde</th><th></th></tr></thead>
        <tbody>${data.users.map((u) => html`<tr data-user="${u.user_id}">
          <td><div class="user-cell">${u.avatar ? html`<img class="avatar" src="${u.avatar}" alt="">` : html`<span class="avatar">${initials(u.nome)}</span>`}<div><b>${u.nome}</b><small>@${u.username}${u.is_admin ? ' • admin' : ''}</small></div></div></td>
          <td class="tabular">${u.song_count ? html`<button class="link-count" data-a="user-songs" type="button" title="Ver músicas enviadas">${u.song_count}</button>` : '0'}</td><td class="tabular">${u.plays}</td><td class="muted">${u.created_at ? new Date(u.created_at.replace(' ', 'T')).toLocaleDateString('pt-BR') : ''}</td>
          <td><div class="row" style="justify-content:flex-end;gap:2px">
            <button class="icon-btn sm" data-a="user-songs" type="button" title="Músicas enviadas" aria-label="Músicas enviadas" ${raw(u.song_count ? '' : 'disabled')}>${icon('library-music', 'sm')}</button>
            <button class="icon-btn sm" data-a="view-as" type="button" title="Ver como">${icon('visibility', 'sm')}</button>
            <button class="icon-btn sm" data-a="edit-user" type="button" title="Editar">${icon('edit', 'sm')}</button>
            <button class="icon-btn sm" data-a="del-user" type="button" title="Excluir">${icon('delete', 'sm')}</button></div></td>
        </tr>`)}</tbody></table></div>`;

    const paint = () => {
      const body = root.querySelector('[data-body]');
      if (!data) { body.innerHTML = '<div class="skeleton" style="height:200px"></div>'; return; }
      root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab));
      const pend = root.querySelector('[data-pending]');
      if (pend) pend.textContent = data.totals.pending ? ` (${data.totals.pending})` : '';
      bkCleanup?.(); bkCleanup = null;
      if (tab === 'backup') { body.innerHTML = '<div data-bk></div>'; bkCleanup = backupPanel(body.querySelector('[data-bk]')); return; }
      if (tab === 'dups') { preview?.audio.pause(); body.innerHTML = '<div data-dups></div>'; bkCleanup = duplicatesPanel(body.querySelector('[data-dups]')); return; }
      if (tab === 'settings') { preview?.audio.pause(); body.innerHTML = '<div data-cfg></div>'; bkCleanup = settingsPanel(body.querySelector('[data-cfg]')); return; }
      if (tab === 'update') { preview?.audio.pause(); body.innerHTML = '<div data-upd></div>'; bkCleanup = updatePanel(body.querySelector('[data-upd]')); return; }
      if (tab === 'media') { body.innerHTML = '<div data-media></div>'; bkCleanup = mediaPanel(body.querySelector('[data-media]')); return; }
      body.innerHTML = String(tab === 'overview' ? overview() : tab === 'songs' ? songs() : users());
    };

    root.innerHTML = String(html`
      <header class="page-head row wrap" style="justify-content:space-between">
        <div><h1>Administração</h1><p>Visão geral do ministério de louvor.</p></div>
        <div class="seg" role="tablist">
          <button type="button" role="tab" data-tab="overview">Painel</button>
          <button type="button" role="tab" data-tab="songs">Aprovações<span data-pending></span></button>
          <button type="button" role="tab" data-tab="users">Usuários</button>
          <button type="button" role="tab" data-tab="media">Capas e Letras</button>
          <button type="button" role="tab" data-tab="dups">Duplicadas</button>
          <button type="button" role="tab" data-tab="update">Atualizar</button>
          <button type="button" role="tab" data-tab="backup">Backup</button>
          <button type="button" role="tab" data-tab="settings">Ajustes</button>
        </div>
      </header>
      <div data-body></div>`);
    paint();
    load();

    const userForm = (u = null) => sheet({
      title: u ? 'Editar usuário' : 'Novo usuário',
      body: String(html`<form class="form" id="user-form">
        <div class="form-row">
          <label class="field"><span>Usuário (login)</span><input class="input" name="username" value="${u?.username || ''}" required pattern="[A-Za-z0-9_.\\-]{3,50}" autocapitalize="off"></label>
          <label class="field"><span>Nome completo</span><input class="input" name="full_name" value="${u?.nome || ''}"></label>
        </div>
        <label class="field"><span>E-mail</span><input class="input" type="email" name="email" value="${u?.email || ''}"></label>
        <label class="field"><span>${u ? 'Nova senha (deixe em branco para manter)' : 'Senha'}</span><input class="input" type="password" name="password" autocomplete="new-password" ${u ? '' : 'required'} minlength="6"></label>
        <label class="setting" style="border:0"><div class="txt"><b>Administrador</b><small>Pode aprovar músicas e gerenciar usuários.</small></div><span class="switch"><input type="checkbox" name="is_admin" ${u?.is_admin ? 'checked' : ''}></span></label>
      </form>`),
      foot: String(html`<button class="btn" data-close type="button">Cancelar</button><button class="btn btn-primary" type="submit" form="user-form">Salvar</button>`),
      onOpen: (d, close) => d.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = formData(e.target);
        f.is_admin = e.target.is_admin.checked;
        if (u) f.user_id = u.user_id;
        await busyBtn(d.querySelector('[type="submit"]'), async () => {
          try { const r = await api(u ? 'update_user' : 'create_user', { body: f, full: true }); toast(r.message, 'success'); close(); load(); } catch (err) { toastError(err); }
        });
      }),
    });

    const offs = [
      on(root, 'click', '[data-tab]', (e, b) => { tab = b.dataset.tab; paint(); }),
      on(root, 'click', '[data-vis]', async (e, b) => {
        const id = Number(b.closest('[data-song]').dataset.song);
        try {
          const r = await api('update_song_visibility', { body: { song_id: id, status: Number(b.dataset.vis) }, full: true });
          toast(r.message, 'success');
          api('track', { query: { id } }).then(upsertTrack).catch(() => {});
          load();
        } catch (err) { toastError(err); }
      }),
      on(root, 'click', '[data-a]', async (e, b) => {
        const a = b.dataset.a;
        const songId = Number(b.closest('[data-song]')?.dataset.song);
        const user = data?.users.find((u) => String(u.user_id) === b.closest('[data-user]')?.dataset.user);
        if (a === 'preview') {
          const s = data.pending_songs.find((x) => x.id === songId);
          if (preview?.id === songId) { preview.audio.paused ? preview.audio.play() : preview.audio.pause(); paint(); return; }
          preview?.audio.pause();
          if (player.playing) player.pause();
          preview = { id: songId, audio: new Audio(s.url_stream) };
          preview.audio.addEventListener('pause', paint);
          // Se o player principal voltar a tocar, a prévia para (nunca duas músicas juntas).
          player.audio.addEventListener('playing', () => preview?.audio.pause(), { once: true });
          preview.audio.addEventListener('play', paint);
          preview.audio.play().catch(() => toast('Não foi possível tocar a prévia.', 'error'));
        } else if (a === 'del-song') {
          const s = data.pending_songs.find((x) => x.id === songId);
          if (!(await confirmDialog(html`Excluir <b>${s.titulo}</b> permanentemente?`, { ok: 'Excluir', danger: true }))) return;
          try { await api('delete_song', { body: { song_id: songId } }); toast('Música excluída.', 'success'); load(); setTracks(await api('tracks')); } catch (err) { toastError(err); }
        } else if (a === 'user-songs') { preview?.audio.pause(); userSongs(user, load); }
        else if (a === 'new-user') userForm();
        else if (a === 'edit-user') userForm(user);
        else if (a === 'del-user') {
          if (!(await confirmDialog(html`Excluir a conta <b>${user.nome}</b> (@${user.username})? As músicas enviadas continuam na biblioteca.`, { ok: 'Excluir', danger: true }))) return;
          try { await api('delete_user', { body: { user_id: user.user_id } }); toast('Usuário excluído.', 'success'); load(); } catch (err) { toastError(err); }
        } else if (a === 'view-as') {
          try { await api('impersonate', { body: { target_user_id: user.user_id } }); localStorage.removeItem('ibmp3.player'); location.href = './'; } catch (err) { toastError(err); }
        }
      }),
    ];
    return () => { offs.forEach((f) => f()); preview?.audio.pause(); bkCleanup?.(); };
  },
};

export { art };
