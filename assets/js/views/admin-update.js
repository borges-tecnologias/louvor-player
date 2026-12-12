/**
 * Administração → Atualizar.
 * O administrador escolhe no computador o pacote louvor-player-x.x.x.zip; o servidor confere o pacote,
 * mostra a versão e as novidades e, ao confirmar, faz um backup automático e aplica a atualização
 * (arquivos + migrações do banco), sem tocar em músicas, capas, configurações e backups.
 */
import { html, icon, raw } from '../lib/dom.js';
import { api, upload as uploadReq } from '../lib/api.js';
import { plural, relativeDate } from '../lib/util.js';
import { toast, toastError, confirmDialog } from '../ui/feedback.js';

const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Markdown simples do CHANGELOG (títulos ###, listas, **negrito** e `código`). */
function mdLite(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  let out = '';
  let open = 0;
  const close = (to) => { while (open > to) { out += '</ul>'; open--; } };
  for (const line of String(text).split('\n')) {
    const h = line.match(/^#{3,4}\s+(.*)/);
    const li = line.match(/^(\s*)[-*]\s+(.*)/);
    if (h) { close(0); out += `<h5>${inline(h[1])}</h5>`; }
    else if (li) {
      const lvl = Math.min(2, Math.floor(li[1].length / 2) + 1);
      while (open < lvl) { out += '<ul>'; open++; }
      close(lvl);
      out += `<li>${inline(li[2])}</li>`;
    } else if (line.trim()) { close(0); out += `<p>${inline(line)}</p>`; }
  }
  close(0);
  return raw(out);
}

export function updatePanel(el) {
  let info = null;
  let alive = true;
  let timer = null;
  let sending = null; // { name, pct }
  let withBackup = true;

  const cmdBox = (cmd) => html`<div class="perm-cmd">
      <small>No <b>Terminal do seu sistema</b>, cole o comando abaixo e pressione Enter:</small>
      <div class="perm-cmd-row"><code>${cmd}</code><button class="btn btn-sm" type="button" data-up="copy" data-cmd="${cmd}">${icon('content-copy', 'sm')}Copiar</button></div>
    </div>`;

  const load = async () => {
    clearTimeout(timer);
    try { info = await api('update_info'); } catch (e) {
      if (alive) el.innerHTML = String(html`<div class="empty">${icon('error')}<h3>Erro ao carregar</h3><p>${e.message}</p></div>`);
      return;
    }
    paint();
    if (info.state?.status === 'running' && alive) timer = setTimeout(load, 1500);
  };

  const verPill = (s) => {
    const [cls, txt] = s.version_cmp > 0 ? ['ok', 'versão mais nova'] : s.version_cmp < 0 ? ['bad', 'versão anterior'] : ['warn', 'mesma versão'];
    return html`<span class="pill ${cls}">${txt}</span>`;
  };

  const stateBox = (s) => {
    if (s.status === 'running') {
      return html`<section class="card up-box">
        <div class="bk-progress">
          <div class="row" style="justify-content:space-between"><b>${icon('system-update', 'sm')} ${s.step || 'Atualizando...'}</b><span class="tabular">${s.percent || 0}%</span></div>
          <div class="progress"><i style="--p:${s.percent || 0}"></i></div>
          <small class="muted">Atualizando para a versão ${s.version}. Não feche esta página.</small>
        </div></section>`;
    }
    if (s.status === 'done') {
      return html`<section class="card up-box"><div class="bk-result ok">
        ${icon('check-circle')}<div><b>Atualização concluída: versão ${s.version}</b>
        <small>Da versão ${s.from} para a ${s.version}: ${plural(s.copied || 0, 'arquivo atualizado', 'arquivos atualizados')}${s.migrations?.length ? `, ${plural(s.migrations.length, 'atualização', 'atualizações')} no banco de dados` : ''}.${s.safety_backup ? ' O estado anterior foi guardado como backup automático (aba Backup).' : ''}</small>
        ${(s.warnings || []).map((w) => html`<small style="color:var(--warning,oklch(0.8 0.14 75))">${w}</small>`)}
        <small>Recarregue o app para usar a versão nova. Nos celulares, o app se atualiza sozinho ao ser aberto.</small></div>
        <div class="up-btns"><button class="btn btn-sm btn-primary" data-up="reload" type="button">${icon('refresh', 'sm')}Recarregar o app</button><button class="btn btn-sm" data-up="dismiss" type="button">Fechar</button></div>
      </div></section>`;
    }
    if (s.status === 'error') {
      return html`<section class="card up-box"><div class="bk-result bad">${icon('error')}<div><b>A atualização não foi concluída</b><small>${s.error}</small>${s.command ? cmdBox(s.command) : ''}${s.safety_backup ? html`<small>Um backup automático foi criado antes; se algo ficou errado, restaure-o na aba Backup.</small>` : ''}</div>
        <button class="btn btn-sm" data-up="dismiss" type="button">Entendi</button></div></section>`;
    }
    // ready: pacote enviado aguardando confirmação
    return html`<section class="card up-box up-ready">
      <div class="up-pkg">
        <div class="up-pkg-ico">${icon('folder-zip')}</div>
        <div>
          <div class="bk-title"><b>Versão ${s.version}</b>${verPill(s)}</div>
          <small class="muted">${s.name} • ${fmtSize(s.size)} • ${plural(s.files_count, 'arquivo', 'arquivos')} • enviado ${relativeDate(s.uploaded_at)}${s.by_name ? ` por ${s.by_name}` : ''}</small>
        </div>
      </div>
      ${s.version_cmp < 0 ? html`<p class="up-warn">${icon('warning', 'sm')}Este pacote é de uma versão <b>anterior</b> à instalada (${s.current}). Instalar volta o player para a versão ${s.version}.</p>` : ''}
      ${s.version_cmp === 0 ? html`<p class="up-warn">${icon('info', 'sm')}É a mesma versão instalada. Instalar reinstala os arquivos do player (útil se algum arquivo foi alterado ou apagado).</p>` : ''}
      ${s.changelog?.length ? html`<div class="up-log"><b>Novidades</b>${s.changelog.map((c) => html`<div class="up-log-ver"><h4>Versão ${c.version}${c.date ? html` <small class="muted">— ${c.date}</small>` : ''}</h4>${mdLite(c.text)}</div>`)}</div>` : ''}
      ${s.blocked?.length ? html`<div class="bk-result bad">${icon('lock')}<div><b>Sem permissão para gravar os arquivos</b><small>O PHP não consegue substituir: ${s.blocked.join(', ')}${s.blocked.length >= 8 ? '...' : ''}</small>${s.command ? cmdBox(s.command) : ''}</div></div>` : ''}
      <label class="up-check"><input type="checkbox" data-up="backup" ${raw(withBackup ? 'checked' : '')}> Fazer um backup completo antes de atualizar (recomendado)</label>
      <div class="up-btns">
        <button class="btn btn-primary" data-up="apply" type="button" ${raw(info.busy ? 'disabled' : '')}>${icon('system-update', 'sm')}Atualizar agora</button>
        ${s.blocked?.length ? html`<button class="btn" data-up="recheck" type="button">${icon('refresh', 'sm')}Conferir de novo</button>` : ''}
        <button class="btn btn-ghost" data-up="cancel" type="button">Descartar pacote</button>
      </div>
      ${info.busy ? html`<small class="muted">Há um backup ou restauração em andamento. Aguarde terminar para atualizar.</small>` : ''}
    </section>`;
  };

  const paint = () => {
    if (!alive) return;
    if (!info) { el.innerHTML = '<div class="skeleton" style="height:200px"></div>'; return; }
    const s = info.state;
    const canUpload = !sending && s?.status !== 'running' && s?.status !== 'ready';
    el.innerHTML = String(html`
      <section class="card up-box">
        <div class="up-cur">
          <div class="up-cur-ico">${icon('system-update')}</div>
          <div><small class="muted">Versão instalada</small><b class="up-cur-ver">Louvor Player ${info.current}</b></div>
        </div>
        <div class="bk-meta">
          <span>PHP ${info.php}</span><span>${icon('database', 'xs')}${info.db}</span><span>${info.server}</span>
        </div>
      </section>
      ${s ? stateBox(s) : ''}
      ${!info.zip || !info.exec ? html`<div class="bk-result bad">${icon('error')}<div><b>Este servidor não permite atualizar pelo painel</b><small>${!info.zip ? 'A extensão ZIP do PHP não está instalada. ' : ''}${!info.exec ? 'A função exec do PHP está desativada.' : ''} Atualize enviando os arquivos pelo gerenciador de arquivos do painel de hospedagem.</small></div></div>`
        : canUpload ? html`<section class="card up-box">
          <h3 class="up-h">Instalar uma nova versão</h3>
          <ol class="up-steps">
            <li>Baixe o pacote da nova versão, no formato <code>louvor-player-x.x.x.zip</code>, e guarde no computador.</li>
            <li>Selecione o arquivo abaixo (ou arraste para cá). Ele é conferido antes de qualquer alteração.</li>
            <li>Confira a versão e as novidades e clique em <b>Atualizar agora</b>.</li>
          </ol>
          <label class="dropzone up-drop" data-up-drop>
            ${icon('upload-file', 'i')}
            <b>Selecionar o pacote no computador</b>
            <small>Arquivo louvor-player-x.x.x.zip</small>
            <input type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden data-up-file>
          </label>
          <p class="muted up-note">${icon('info', 'xs')} A atualização mantém músicas, capas, letras, playlists, usuários, configurações (<code>config/bd.php</code>) e backups. O banco de dados é atualizado automaticamente quando a versão nova precisar.</p>
        </section>`
        : sending ? html`<section class="card up-box"><div class="bk-progress">
            <div class="row" style="justify-content:space-between"><b>${icon('cloud-upload', 'sm')} Enviando ${sending.name}...</b><span class="tabular">${sending.pct}%</span></div>
            <div class="progress"><i style="--p:${sending.pct}"></i></div></div></section>` : ''}`);
  };

  const sendFile = async (file) => {
    if (!/\.zip$/i.test(file.name)) { toast('Selecione o arquivo .zip do pacote (louvor-player-x.x.x.zip).', 'warning'); return; }
    if (/^backup-/i.test(file.name) && !(await confirmDialog('Este arquivo parece ser um backup, não um pacote de atualização. Enviar mesmo assim?', { ok: 'Enviar' }))) return;
    const uid = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const size = info.chunk_size || 8 * 1048576;
    sending = { name: file.name, pct: 0 };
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
            r = await uploadReq('update_upload', fd, (p) => {
              sending.pct = Math.min(99, Math.floor(((offset + (end - offset) * p) / file.size) * 100));
              const bar = el.querySelector('.bk-progress .progress i');
              if (bar) bar.style.setProperty('--p', sending.pct);
              const pc = el.querySelector('.bk-progress .tabular');
              if (pc) pc.textContent = `${sending.pct}%`;
            });
            break;
          } catch (err) {
            if (attempt >= 3 || err.status === 422 || err.status === 409) throw err;
            await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
          }
        }
        offset = end;
        if (end >= file.size) toast(r.message, 'success');
      }
    } catch (err) { toastError(err); }
    sending = null;
    load();
  };

  const onClick = async (e) => {
    const b = e.target.closest('[data-up]');
    if (!b || b.dataset.up === 'backup') return;
    const a = b.dataset.up;
    if (a === 'copy') {
      try { await navigator.clipboard.writeText(b.dataset.cmd); toast('Comando copiado.', 'success'); } catch { toast('Selecione o comando e copie manualmente.', 'warning'); }
    } else if (a === 'recheck') {
      load();
    } else if (a === 'cancel' || a === 'dismiss') {
      try { const r = await api('update_cancel', { body: {}, full: true }); if (a === 'cancel') toast(r.message); } catch (err) { toastError(err); }
      load();
    } else if (a === 'reload') {
      b.disabled = true;
      try { await api('update_cancel', { body: {} }); } catch { /* ignore */ }
      try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch { /* ignore */ }
      location.reload();
    } else if (a === 'apply') {
      const s = info.state;
      const what = s.version_cmp < 0 ? `voltar o Louvor Player da versão ${info.current} para a ${s.version} (anterior)` : s.version_cmp === 0 ? `reinstalar a versão ${s.version}` : `atualizar o Louvor Player da versão ${info.current} para a ${s.version}`;
      if (!(await confirmDialog(html`Deseja ${what}?<br><small class="muted">${withBackup ? 'Antes, um backup completo será feito automaticamente. ' : 'Sem backup antes: não será possível desfazer pela aba Backup. '}Músicas, capas, usuários e configurações são mantidos.</small>`, { title: 'Atualizar o Louvor Player', ok: s.version_cmp < 0 ? 'Voltar versão' : 'Atualizar agora', danger: s.version_cmp < 0 }))) return;
      b.disabled = true;
      try {
        await api('update_apply', { body: { backup: withBackup ? 1 : 0 } });
      } catch (err) {
        toastError(err);
      }
      load();
    }
  };
  const onChange = (e) => {
    if (e.target.matches('[data-up-file]') && e.target.files[0]) { sendFile(e.target.files[0]); e.target.value = ''; }
    if (e.target.matches('[data-up="backup"]')) withBackup = e.target.checked;
  };
  const onDrag = (e) => {
    const z = e.target.closest?.('[data-up-drop]');
    if (!z) return;
    e.preventDefault();
    z.classList.toggle('over', e.type === 'dragover' || e.type === 'dragenter');
    if (e.type === 'drop' && e.dataTransfer.files[0]) sendFile(e.dataTransfer.files[0]);
  };
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  for (const t of ['dragenter', 'dragover', 'dragleave', 'drop']) el.addEventListener(t, onDrag);

  paint();
  load();
  return () => { alive = false; clearTimeout(timer); };
}
