import { html, icon, on, formData } from '../lib/dom.js';
import { state, setSettings, allTracks, setCategories, listen } from '../lib/store.js';
import { api, upload } from '../lib/api.js';
import { isIOS, isStandalone, initials, plural } from '../lib/util.js';
import { sheet, toast, toastError, confirmDialog, promptDialog, busy } from '../ui/feedback.js';
import { pin, clearAll, clearWebCache, storageInfo, fmtBytes, requestPersistence } from '../features/offline.js';
import { player } from '../player/player.js';

import { BANDS, PRESETS } from '../player/fx.js';

const isMobileUA = isIOS || /Android/i.test(navigator.userAgent);

const THEMES = [
  ['default', 'Ametista', 295], ['blue', 'Safira', 255], ['green', 'Esmeralda', 158],
  ['red', 'Rubi', 22], ['gold', 'Ouro', 78], ['rose', 'Rosa', 350], ['auto', 'Automático (cor da capa)', null],
];

export const installState = { prompt: null };
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installState.prompt = e; });

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'default' || theme === 'purple' ? '' : theme;
  if (!document.documentElement.dataset.theme) delete document.documentElement.dataset.theme;
}

const sw = (key, label, desc, { disabled = false } = {}) => html`
  <label class="setting"><div class="txt"><b>${label}</b><small>${desc}</small></div>
  <span class="switch"><input type="checkbox" data-set="${key}" ${state.settings[key] ? 'checked' : ''} ${disabled ? 'disabled' : ''}></span></label>`;

export default {
  title: 'Ajustes',
  render(root) {
    const u = state.user;
    const paint = () => {
      root.innerHTML = String(html`
        <header class="page-head"><h1>Ajustes</h1></header>
        <div class="grid-2" style="align-items:start">
          <div class="stack">
            <section class="card">
              <div class="row" style="gap:16px">
                <label style="position:relative;cursor:pointer" title="Trocar foto">
                  ${u.avatar ? html`<img class="avatar lg" src="${u.avatar}" alt="">` : html`<span class="avatar lg">${initials(u.nome)}</span>`}
                  <span class="icon-btn sm" style="position:absolute;right:-4px;bottom:-4px;background:var(--accent);color:var(--accent-ink)">${icon('photo-camera', 'sm')}</span>
                  <input type="file" accept="image/*" hidden data-avatar>
                </label>
                <div class="grow"><h2 class="ellipsis">${u.nome}</h2><p class="muted">@${u.username}${u.is_admin ? ' • administrador' : ''}</p>
                  <button class="btn btn-sm mt-1" data-a="name" type="button">${icon('edit')}Editar nome</button></div>
              </div>
            </section>

            <section class="card">
              <div class="card-title">${icon('contrast', 'sm')} Aparência</div>
              <div class="theme-swatches">${THEMES.map(([k, label, h]) => html`<button class="swatch ${h == null ? 'auto' : ''}" style="--h:${h ?? 0}" data-theme="${k}" aria-pressed="${(u.theme === k) || (k === 'default' && ['purple', '', null].includes(u.theme))}" title="${label}" aria-label="${label}" type="button"></button>`)}</div>
              <p class="muted mt-1" style="font-size:13px">“Automático” muda a cor do app conforme a capa da música tocando.</p>
            </section>

            <section class="card">
              <div class="card-title">${icon('graphic-eq', 'sm')} Reprodução</div>
              <div class="settings-list">
                ${sw('normalize', 'Volume equilibrado', isIOS ? 'No iPhone o volume é controlado só pelo sistema; sem efeito aqui.' : 'Iguala o volume entre músicas (medido em LUFS no servidor).', { disabled: isIOS })}
                ${sw('skipSilence', 'Pular silêncios', 'Começa direto no som e passa à próxima quando a música termina em silêncio.')}
                ${sw('autoPrefetch', 'Pré-carregar a próxima música', 'Garante a troca de faixa com a tela desligada, mesmo com sinal fraco.')}
                <div class="setting"><div class="txt"><b>Transição suave</b><small>${isIOS ? 'Indisponível no iPhone (restrição do sistema).' : 'Abaixa o final e sobe o início das músicas.'}</small></div>
                  <select class="select" data-set-num="crossfade" style="width:auto" ${isIOS ? 'disabled' : ''}>${[0, 3, 5, 8].map((s) => html`<option value="${s}" ${Number(state.settings.crossfade) === s ? 'selected' : ''}>${s ? `${s} s` : 'Desligada'}</option>`)}</select></div>
                <div class="setting"><div class="txt"><b>Fim do tempo de oração</b><small>Duração do fade-out antes de pausar.</small></div>
                  <select class="select" data-set-num="prayerFade" style="width:auto" ${isIOS ? 'disabled' : ''}>${[0, 10, 15, 30, 60].map((s) => html`<option value="${s}" ${Number(state.settings.prayerFade) === s ? 'selected' : ''}>${s ? `${s} s` : 'Sem fade'}</option>`)}</select></div>
                <button class="setting" data-a="eq" type="button">${icon('tune')}<div class="txt"><b>Equalizador</b><small>${state.settings.eqEnabled ? `Ativo • ${PRESETS[state.settings.eqPreset]?.label || 'Personalizado'}` : 'Desligado'}</small></div>${icon('chevron-right')}</button>
                <button class="setting" data-a="diag" type="button">${icon('monitor-heart')}<div class="txt"><b>Diagnóstico de reprodução</b><small>Mostra por que a música parou (tela apagada, rede, erros).</small></div>${icon('chevron-right')}</button>
                <button class="setting" data-a="car" type="button">${icon('directions-car')}<div class="txt"><b>Modo Carro</b><small>Botões grandes, tela acesa e comandos de voz.</small></div>${icon('chevron-right')}</button>
              </div>
            </section>
          </div>

          <div class="stack">
            <section class="card">
              <div class="card-title">${icon('offline-pin', 'sm')} Offline e armazenamento</div>
              <div class="settings-list">
                <div class="setting"><div class="txt"><b>${plural(state.pinned?.size || 0, 'música salva', 'músicas salvas')}</b><small data-storage>Calculando espaço...</small></div><a class="btn btn-sm" href="#/offline">Ver</a></div>
                <button class="setting" data-a="pin-fav" type="button">${icon('favorite')}<div class="txt"><b>Salvar favoritas offline</b><small>${plural(allTracks().filter((t) => t.favorita).length, 'música', 'músicas')}</small></div></button>
                <button class="setting" data-a="pin-all" type="button">${icon('cloud-download')}<div class="txt"><b>Salvar toda a biblioteca</b><small>Ideal para viagens e lugares sem sinal.</small></div></button>
                <button class="setting" data-a="clear-audio" type="button">${icon('delete-sweep')}<div class="txt"><b>Remover músicas offline</b><small>Libera espaço no aparelho.</small></div></button>
                <button class="setting" data-a="clear-web" type="button">${icon('cleaning-services')}<div class="txt"><b>Limpar cache do app</b><small>Resolve telas desatualizadas. Não apaga músicas.</small></div></button>
              </div>
            </section>

            <section class="card">
              <div class="card-title">${icon('library-music', 'sm')} Músicas</div>
              <div class="settings-list">
                <button class="setting" data-a="upload" type="button">${icon('cloud-upload')}<div class="txt"><b>Enviar músicas</b><small>Do celular ou computador.</small></div>${icon('chevron-right')}</button>
                <button class="setting" data-a="youtube" type="button">${icon('smart-display')}<div class="txt"><b>Importar do YouTube</b><small>Com capa, título e artista automáticos.</small></div>${icon('chevron-right')}</button>
                ${state.isRealAdmin ? html`<button class="setting" data-a="categories" type="button">${icon('sell')}<div class="txt"><b>Categorias</b><small>Criar, renomear e excluir.</small></div>${icon('chevron-right')}</button>` : ''}
              </div>
            </section>

            <section class="card">
              <div class="card-title">${icon('lock', 'sm')} Conta</div>
              <div class="settings-list">
                <button class="setting" data-a="password" type="button">${icon('key')}<div class="txt"><b>Alterar senha</b><small>Outros aparelhos conectados pelo app serão desconectados.</small></div>${icon('chevron-right')}</button>
                ${state.isRealAdmin ? html`
                  <a class="setting" href="#/admin">${icon('admin-panel-settings')}<div class="txt"><b>Painel administrativo</b><small>Usuários, aprovações e estatísticas.</small></div>${icon('chevron-right')}</a>
                  <button class="setting" data-a="impersonate" type="button">${icon('visibility')}<div class="txt"><b>Ver como outro usuário</b><small>Para ajudar alguém com a biblioteca dele.</small></div>${icon('chevron-right')}</button>` : ''}
                <button class="setting" data-a="logout" type="button" style="color:oklch(0.75 0.15 25)">${icon('logout')}<div class="txt"><b>Sair</b></div></button>
              </div>
            </section>

            <section class="card">
              <div class="card-title">${icon('info', 'sm')} Sobre</div>
              <div class="settings-list">
                ${!isStandalone ? html`<button class="setting" data-a="install" type="button">${icon('download')}<div class="txt"><b>Instalar o app</b><small>${isIOS ? 'No Safari: Compartilhar → “Adicionar à Tela de Início”.' : 'Abre em tela cheia e toca melhor em segundo plano.'}</small></div></button>` : ''}
                <button class="setting only-desktop" data-a="keys" type="button">${icon('menu')}<div class="txt"><b>Atalhos de teclado</b></div>${icon('chevron-right')}</button>
                <div class="setting"><div class="txt"><b>Louvor Player</b><small>Versão ${document.documentElement.dataset.version} • Borges Tecnologias • ${plural(state.order.length, 'música', 'músicas')} na biblioteca</small></div></div>
              </div>
            </section>
          </div>
        </div>`);
      storageInfo().then((s) => {
        const el = root.querySelector('[data-storage]');
        if (el) el.textContent = s.quota ? `${fmtBytes(s.usage)} usados de ${fmtBytes(s.quota)}${s.persisted ? ' • armazenamento protegido' : ''}` : 'Espaço indisponível neste navegador.';
      });
    };
    paint();

    const offs = [
      on(root, 'change', '[data-set]', (e, i) => { setSettings({ [i.dataset.set]: i.checked }); player.applyVolume(); }),
      on(root, 'change', '[data-set-num]', (e, s) => setSettings({ [s.dataset.setNum]: Number(s.value) })),
      on(root, 'click', '[data-theme]', async (e, b) => {
        const theme = b.dataset.theme;
        applyTheme(theme);
        state.user.theme = theme;
        root.querySelectorAll('[data-theme]').forEach((x) => x.setAttribute('aria-pressed', x === b));
        try { await api('save_user_theme', { body: { theme } }); } catch (err) { toastError(err); }
      }),
      on(root, 'change', '[data-avatar]', async (e, input) => {
        const f = input.files[0];
        if (!f) return;
        const fd = new FormData();
        fd.append('avatar', f);
        toast('Enviando foto...');
        try { const r = await upload('update_profile', fd); state.user = { ...state.user, ...r.data }; paint(); toast('Foto atualizada!', 'success'); } catch (err) { toastError(err); }
      }),
      on(root, 'click', '[data-a]', async (e, b) => {
        const a = b.dataset.a;
        if (a === 'name') {
          const n = await promptDialog({ title: 'Seu nome', label: 'Nome completo', value: u.full_name || u.nome });
          if (n) { try { const r = await api('update_profile', { body: { full_name: n } }); state.user = { ...state.user, ...r }; paint(); toast('Nome atualizado.', 'success'); } catch (err) { toastError(err); } }
        } else if (a === 'eq') eqSheet();
        else if (a === 'car') import('../features/car.js').then((m) => m.openCar());
        else if (a === 'pin-fav') pin(allTracks().filter((t) => t.favorita).map((t) => t.id));
        else if (a === 'pin-all') { if (await confirmDialog(`Baixar ${state.order.length} músicas para o aparelho? Pode ocupar bastante espaço; prefira o Wi-Fi.`, { title: 'Salvar biblioteca offline', ok: 'Baixar' })) { requestPersistence(); pin(state.order); } }
        else if (a === 'diag') diagSheet();
        else if (a === 'clear-audio') { if (await confirmDialog('Remover todas as músicas salvas offline deste aparelho?', { ok: 'Remover', danger: true })) { await clearAll(); toast('Músicas offline removidas.', 'success'); paint(); } }
        else if (a === 'clear-web') { await clearWebCache(); toast('Cache limpo. Recarregando...', 'success'); setTimeout(() => location.reload(), 800); }
        else if (a === 'upload') import('../features/importer.js').then((m) => m.openUpload());
        else if (a === 'youtube') import('../features/importer.js').then((m) => m.openYouTube());
        else if (a === 'categories') categoriesSheet();
        else if (a === 'password') passwordSheet();
        else if (a === 'impersonate') impersonateSheet();
        else if (a === 'logout') logout();
        else if (a === 'install') {
          if (installState.prompt) { installState.prompt.prompt(); installState.prompt = null; }
          else toast(isIOS ? 'No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”.' : 'Use o menu do navegador → “Instalar app”.', 'info', { duration: 6000 });
        } else if (a === 'keys') keysSheet();
      }),
      listen('offline', paint),
    ];
    return () => offs.forEach((f) => f());
  },
};

export async function logout() {
  try { await api('logout', { body: {} }); } catch { /* segue */ }
  localStorage.clear();
  location.href = './';
}

function diagSheet() {
  const TYPES = { 'pausa do sistema': 'bad', erro: 'bad', travou: 'warn', 'áudio web': 'warn', offline: 'warn', fim: 'warn' };
  const render = async () => {
    const { diagLog } = await import('../player/player.js');
    const log = diagLog().reverse();
    return log.length ? html`<div class="diag-list">${log.map((e) => html`
      <div class="diag-row ${TYPES[e.type] || ''}">
        <span class="diag-time">${new Date(e.t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
        <span class="diag-main"><b>${e.type}</b>${e.detail ? html` <span>${e.detail}</span>` : ''}</span>
        <span class="diag-flags" title="${e.vis === 'h' ? 'tela apagada / segundo plano' : 'app visível'} • ${e.net ? 'com internet' : 'sem internet'}">${icon(e.vis === 'h' ? 'visibility-off' : 'visibility', 'xs')}${icon(e.net ? 'wifi' : 'wifi-off', 'xs')}</span>
      </div>`)}</div>`
      : html`<div class="empty">${icon('monitor-heart')}<h3>Nada registrado ainda</h3><p>Toque músicas normalmente; se algo parar sozinho, o motivo aparece aqui.</p></div>`;
  };
  sheet({
    title: 'Diagnóstico de reprodução',
    wide: true,
    body: '<p class="muted" style="margin-bottom:12px">Últimos eventos do player neste aparelho. Se a música parar sozinha, copie e envie para o suporte. <span data-build></span></p><div data-diag></div>',
    foot: String(html`<button class="btn" type="button" data-diag-clear>${icon('delete', 'sm')}Limpar</button><button class="btn btn-primary" type="button" data-diag-copy>${icon('content-copy', 'sm')}Copiar</button>`),
    onOpen: async (d) => {
      const box = d.querySelector('[data-diag]');
      box.innerHTML = String(await render());
      import('../player/player.js').then((m) => { d.querySelector('[data-build]').textContent = `(versão do player: ${m.PLAYER_BUILD})`; });
      d.querySelector('[data-diag-copy]').addEventListener('click', async () => {
        const { diagLog } = await import('../player/player.js');
        const { PLAYER_BUILD } = await import('../player/player.js');
        const txt = `Diagnóstico Louvor — player ${PLAYER_BUILD} — ${navigator.userAgent}\n` + diagLog().map((e) => `${new Date(e.t).toLocaleString('pt-BR')} [${e.vis === 'h' ? 'apagada' : 'visível'}|${e.net ? 'online' : 'offline'}] ${e.type}: ${e.detail}`).join('\n');
        try { await navigator.clipboard.writeText(txt); toast('Diagnóstico copiado.', 'success'); } catch { toast('Não foi possível copiar.', 'warning'); }
      });
      d.querySelector('[data-diag-clear]').addEventListener('click', async () => {
        (await import('../player/player.js')).clearDiag();
        box.innerHTML = String(await render());
      });
    },
  });
}

function eqSheet() {
  const body = () => html`
    <label class="setting" style="border:0"><div class="txt"><b>Ativar equalizador</b><small>${isMobileUA ? 'Atenção: no celular (Android e iPhone), com o equalizador ligado a música pode ficar muda ou parar quando a tela apaga. Para ouvir com a tela desligada, deixe-o desligado.' : 'Processamento em tempo real no aparelho.'}</small></div>
      <span class="switch"><input type="checkbox" data-eq-on ${state.settings.eqEnabled ? 'checked' : ''}></span></label>
    <div class="chips" style="flex-wrap:wrap;margin:6px 0 18px;padding:0">${Object.entries(PRESETS).map(([k, p]) => html`<button class="chip ${state.settings.eqPreset === k ? 'is-active' : ''}" data-preset="${k}" type="button">${p.label}</button>`)}</div>
    <div class="eq-bands">${BANDS.map((b, i) => html`<div class="eq-band"><input type="range" min="-12" max="12" step="1" value="${state.settings.eqGains[i]}" data-band="${i}" aria-label="${b.label} Hz"><small>${b.label}</small></div>`)}</div>`;
  sheet({
    title: 'Equalizador',
    body: String(body()),
    onOpen: async (d) => {
      const fx = await import('../player/fx.js');
      const confirmMobile = async () => !isMobileUA || await confirmDialog('No celular, com o equalizador ligado a música pode ficar muda ou parar quando a tela apaga. Ligar mesmo assim?', { title: 'Equalizador', ok: 'Ligar' });
      d.addEventListener('change', async (e) => {
        if (!e.target.matches('[data-eq-on]')) return;
        if (e.target.checked && !(await confirmMobile())) { e.target.checked = false; return; }
        fx.setEnabled(e.target.checked);
      });
      d.addEventListener('input', (e) => { if (e.target.matches('[data-band]')) { fx.setBand(Number(e.target.dataset.band), e.target.value); d.querySelectorAll('[data-preset]').forEach((c) => c.classList.remove('is-active')); } });
      d.addEventListener('click', (e) => {
        const p = e.target.closest('[data-preset]');
        if (!p) return;
        fx.setPreset(p.dataset.preset);
        // Escolher um estilo NÃO liga mais o equalizador sozinho no celular (era o que mutava o som com a tela apagada).
        if (!state.settings.eqEnabled && !isMobileUA) fx.setEnabled(true);
        d.querySelector('.sheet-body').innerHTML = String(body());
      });
    },
  });
}

function passwordSheet() {
  sheet({
    title: 'Alterar senha',
    body: String(html`<form class="form" id="pw-form">
      <label class="field"><span>Senha atual</span><input class="input" type="password" name="current_password" autocomplete="current-password" required></label>
      <label class="field"><span>Nova senha</span><input class="input" type="password" name="new_password" autocomplete="new-password" minlength="6" required><small>Mínimo de 6 caracteres. Prefira uma frase fácil de lembrar.</small></label>
      <label class="field"><span>Confirmar nova senha</span><input class="input" type="password" name="confirm" autocomplete="new-password" required></label>
    </form>`),
    foot: String(html`<button class="btn" data-close type="button">Cancelar</button><button class="btn btn-primary" type="submit" form="pw-form">Salvar</button>`),
    onOpen: (d, close) => d.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      if (f.new_password !== f.confirm) return toast('As senhas não conferem.', 'error');
      await busy(d.querySelector('[type="submit"]'), async () => {
        try { const r = await api('change_password', { body: f, full: true }); toast(r.message, 'success'); close(); } catch (err) { toastError(err); }
      });
    }),
  });
}

async function impersonateSheet() {
  let users = [];
  try { users = await api('users_list'); } catch (e) { return toastError(e); }
  sheet({
    title: 'Ver como',
    body: String(html`<p class="text-2" style="margin-bottom:12px">Você verá a biblioteca, playlists e favoritas da pessoa. Um aviso no topo permite voltar.</p>
      <div class="pick-list">${users.filter((x) => x.id !== state.user.id).map((x) => html`<button class="pick" data-u="${x.id}" type="button">${x.avatar ? html`<img class="avatar" src="${x.avatar}" alt="">` : html`<span class="avatar">${initials(x.nome)}</span>`}<span class="grow">${x.nome}<br><small>@${x.username}${x.is_admin ? ' • admin' : ''}</small></span></button>`)}</div>`),
    onOpen: (d, close) => d.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-u]');
      if (!b) return;
      close();
      try { await api('impersonate', { body: { target_user_id: Number(b.dataset.u) } }); localStorage.removeItem('ibmp3.player'); location.href = './'; } catch (err) { toastError(err); }
    }),
  });
}

async function categoriesSheet() {
  const paint = (d) => {
    d.querySelector('.sheet-body').innerHTML = String(html`
      <form class="row" data-new style="margin-bottom:14px"><input class="input" name="name" placeholder="Nova categoria" maxlength="60" required><button class="btn btn-primary" type="submit">${icon('add')}Criar</button></form>
      <div class="pick-list" style="max-height:none">${state.categories.map((c) => html`<div class="pick"><span class="grow">${c.name}</span><small>${c.track_count}</small>
        ${c.name !== 'Indefinida' ? html`<button class="icon-btn sm" data-ren="${c.id}" type="button" aria-label="Renomear">${icon('edit', 'sm')}</button><button class="icon-btn sm" data-del="${c.id}" type="button" aria-label="Excluir">${icon('delete', 'sm')}</button>` : ''}</div>`)}</div>`);
  };
  const reload = async () => setCategories(await api('categories'));
  sheet({
    title: 'Categorias',
    body: '',
    onOpen: (d) => {
      paint(d);
      d.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api('categories_manage', { body: { operation: 'create', name: e.target.name.value } }); await reload(); paint(d); toast('Categoria criada.', 'success'); } catch (err) { toastError(err); }
      });
      d.addEventListener('click', async (e) => {
        const ren = e.target.closest('[data-ren]');
        const del = e.target.closest('[data-del]');
        const c = state.categories.find((x) => String(x.id) === (ren || del)?.dataset[ren ? 'ren' : 'del']);
        if (!c) return;
        try {
          if (ren) {
            const n = await promptDialog({ title: 'Renomear categoria', value: c.name });
            if (!n) return;
            await api('categories_manage', { body: { operation: 'rename', id: c.id, name: n } });
          } else {
            if (!(await confirmDialog(`Excluir “${c.name}”? As ${c.track_count} músicas irão para “Indefinida”.`, { ok: 'Excluir', danger: true }))) return;
            await api('categories_manage', { body: { operation: 'delete', id: c.id } });
          }
          await reload();
          const tr = await api('tracks');
          (await import('../lib/store.js')).setTracks(tr);
          paint(d);
        } catch (err) { toastError(err); }
      });
    },
  });
}

function keysSheet() {
  const k = (keys, what) => html`<div class="setting"><div class="txt"><b>${what}</b></div><span class="row">${keys.map((x) => html`<span class="kbd">${x}</span>`)}</span></div>`;
  sheet({
    title: 'Atalhos de teclado',
    body: String(html`<div class="settings-list">
      ${k(['Espaço'], 'Tocar / pausar')}${k(['→'], 'Avançar 5 s')}${k(['←'], 'Voltar 5 s')}
      ${k(['Shift', '→'], 'Próxima música')}${k(['Shift', '←'], 'Música anterior')}
      ${k(['↑'], 'Aumentar volume')}${k(['↓'], 'Diminuir volume')}${k(['L'], 'Favoritar')}
      ${k(['F'], 'Player em tela cheia')}${k(['C'], 'Modo Culto')}${k(['S'], 'Aleatório')}${k(['R'], 'Repetir')}${k(['/'], 'Buscar')}
    </div>`),
  });
}
