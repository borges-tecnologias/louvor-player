import { html, icon, on } from '../lib/dom.js';
import { state, listen, setSettings, track, allTracks } from '../lib/store.js';
import { api } from '../lib/api.js';
import { fmtMinutes, plural, art, initials } from '../lib/util.js';
import { timer } from '../features/prayer-timer.js';
import { room, createRoom, joinRoom, leaveRoom, inviteLink, unlockAudio } from '../features/room.js';
import { player } from '../player/player.js';
import { toast, toastError } from '../ui/feedback.js';
import { playlistTracks } from '../ui/actions.js';

function timerCard() {
  if (timer.active) {
    const pct = timer.total ? Math.round((1 - timer.remaining / timer.total) * 100) : 0;
    return html`<div class="card center stack" data-timer-card>
      <div class="ring-wrap" style="justify-self:center"><div class="ring" style="--v:${pct};width:180px"></div>
        <div class="ring-label"><b data-left>${timer.label}</b><small>${player.playing ? 'em oração' : 'pausado — toque play'}</small></div></div>
      <div class="row" style="justify-content:center;flex-wrap:wrap">
        <button class="btn" data-add="15" type="button">+15 min</button>
        <button class="btn" data-add="30" type="button">+30 min</button>
        <button class="btn ${player.playing ? '' : 'btn-primary'}" data-a="toggle" type="button">${icon(player.playing ? 'pause' : 'play-arrow')}${player.playing ? 'Pausar' : 'Continuar'}</button>
        <button class="btn btn-danger" data-a="cancel" type="button">Encerrar</button>
      </div></div>`;
  }
  return html`<div class="card stack" data-timer-card>
    <div class="card-title">${icon('timer', 'sm')} Iniciar tempo de oração</div>
    <p class="text-2" style="font-size:14px">A música toca e o tempo corre; no fim, o volume abaixa suavemente e a música pausa — mesmo com a tela desligada.</p>
    <div class="chips" style="flex-wrap:wrap;margin:0;padding:0">${[15, 30, 45, 60, 90, 120].map((m) => html`<button class="chip" data-min="${m}" type="button">${m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}` : `${m} min`}</button>`)}</div>
    <form class="row" data-custom><input class="input" type="number" min="1" max="720" name="m" placeholder="Minutos" style="max-width:140px"><button class="btn" type="submit">Iniciar</button></form>
  </div>`;
}

function statsHtml(s) {
  const pct = Math.min(100, Math.round((s.today_minutes / Math.max(1, s.daily_goal_minutes)) * 100));
  const max = Math.max(...s.weekly_days.map((d) => d.minutes), s.daily_goal_minutes, 1);
  const level = (m) => (m <= 0 ? 0 : m < s.daily_goal_minutes * 0.34 ? 1 : m < s.daily_goal_minutes * 0.67 ? 2 : m < s.daily_goal_minutes ? 3 : 4);
  // Alinha o mapa de calor para começar no domingo.
  const first = new Date(`${s.heatmap[0].date}T12:00`);
  const pad = first.getDay();
  return html`
    <div class="kpis">
      <div class="kpi"><small>${icon('self-improvement')} Hoje</small><b>${s.today_minutes}<span style="font-size:16px"> / ${s.daily_goal_minutes} min</span></b><span>${pct}% da meta</span></div>
      <div class="kpi"><small>${icon('local-fire-department')} Sequência</small><b>${s.streak_days}</b><span>${s.streak_days === 1 ? 'dia' : 'dias seguidos'}</span></div>
      <div class="kpi"><small>${icon('schedule')} Semana</small><b>${fmtMinutes(s.week_total_minutes)}</b><span>últimos 7 dias</span></div>
      <div class="kpi"><small>${icon('verified-user')} Total</small><b>${fmtMinutes(s.total_minutes)}</b><span>${plural(s.total_days, 'dia', 'dias')} de oração • recorde ${fmtMinutes(s.best_day_minutes)}</span></div>
    </div>
    <div class="grid-2 mt-2">
      <div class="card"><div class="card-title">${icon('equalizer', 'sm')} Últimos 7 dias</div>
        <div class="bars">${s.weekly_days.map((d, i) => html`<div class="bar ${i === 6 ? 'today' : ''}" style="--f:${(d.minutes / max).toFixed(3)}"><span class="val">${d.minutes || ''}</span><div class="col"></div><label>${d.label}</label></div>`)}</div>
      </div>
      <div class="card"><div class="card-title">${icon('history', 'sm')} Constância (12 semanas)</div>
        <div class="heat">${Array.from({ length: pad }, () => html`<i style="visibility:hidden"></i>`)}${s.heatmap.map((d) => html`<i data-l="${level(d.minutes)}" title="${new Date(`${d.date}T12:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}: ${d.minutes} min"></i>`)}</div>
        <div class="row mt-1" style="justify-content:flex-end;gap:4px;font-size:11px"><span class="muted">menos</span>${[0, 1, 2, 3, 4].map((l) => html`<span class="heat" style="display:inline-grid;grid-template-rows:1fr"><i data-l="${l}" style="width:12px"></i></span>`)}<span class="muted">meta</span></div>
      </div>
    </div>`;
}

export default {
  title: 'Oração',
  render(root) {
    const prayerLists = state.playlists.filter((p) => !p.is_smart && /ora[cç][aã]o|adora|culto|instrument/i.test(p.name));
    const instrumental = state.categories.find((c) => /instrumental/i.test(c.name) && c.track_count > 0);

    const paint = () => {
      root.innerHTML = String(html`
        <header class="page-head"><h1>Oração</h1><p>“Orai sem cessar.” — 1 Tessalonicenses 5:17</p></header>
        <div class="grid-2">
          <div data-timer>${timerCard()}</div>
          <div class="card stack">
            <div class="card-title">${icon('groups', 'sm')} Orar juntos</div>
            ${room.code ? html`<p class="text-2">Você está na sala <b>${room.code}</b>.</p><a class="btn btn-primary" href="#/room/${room.code}">${icon('arrow-forward')}Abrir sala</a>`
              : html`<p class="text-2" style="font-size:14px">Crie uma sala e convide pessoas: todos ouvem a mesma música, no mesmo momento, cada um no seu celular.</p>
                <div class="row wrap"><button class="btn btn-primary" data-a="create" type="button">${icon('add')}Criar sala</button></div>
                <form class="row" data-join><input class="input" name="code" placeholder="Código (ex.: ORAR-123)" autocapitalize="characters" style="max-width:220px"><button class="btn" type="submit">Entrar</button></form>`}
          </div>
        </div>
        ${prayerLists.length || instrumental ? html`<section class="section"><div class="section-head"><h2>Para orar</h2></div>
          <div class="chips" style="flex-wrap:wrap;margin:0;padding:0">
            ${prayerLists.map((p) => html`<button class="chip" data-pl="${p.id}" type="button">${icon('playlist-play')}${p.name}</button>`)}
            ${instrumental ? html`<button class="chip" data-cat="${instrumental.id}" type="button">${icon('graphic-eq')}${instrumental.name}</button>` : ''}
          </div></section>` : ''}
        <section class="section">
          <div class="section-head"><h2>Sua jornada</h2>
            <label class="row" style="font-size:13px;font-weight:600;color:var(--muted)">Meta diária
              <select class="select" data-goal style="width:auto;min-height:36px;padding-block:4px">${[15, 30, 45, 60, 90, 120].map((m) => html`<option value="${m}" ${m === Number(state.settings.prayerGoal) ? 'selected' : ''}>${m} min</option>`)}</select>
            </label>
          </div>
          <div data-stats><div class="skeleton" style="height:120px"></div></div>
        </section>
        <section class="section">
          <div class="card row wrap" style="justify-content:space-between">
            <div><b>Orou sem o app?</b><p class="text-2" style="font-size:14px">Registre o tempo para manter sua sequência.</p></div>
            <div class="row">${[15, 30, 60].map((m) => html`<button class="btn btn-sm" data-log="${m}" type="button">+${m} min</button>`)}</div>
          </div>
        </section>`);
      loadStats();
    };

    const loadStats = async () => {
      const box = root.querySelector('[data-stats]');
      try {
        const s = await api('prayer_stats', { query: { goal: state.settings.prayerGoal } });
        if (box) box.innerHTML = String(statsHtml(s));
      } catch (e) {
        if (box) box.innerHTML = String(html`<p class="muted">${icon('wifi-off', 'sm')} ${e.message}</p>`);
      }
    };

    paint();

    const offs = [
      on(root, 'click', '[data-min]', (e, b) => { timer.start(Number(b.dataset.min)); }),
      on(root, 'click', '[data-add]', (e, b) => timer.addMinutes(Number(b.dataset.add))),
      on(root, 'submit', '[data-custom]', (e, f) => { e.preventDefault(); const m = Number(f.m.value); if (m > 0) timer.start(Math.min(720, m)); }),
      on(root, 'submit', '[data-join]', async (e, f) => { e.preventDefault(); if (await joinRoom(f.code.value)) location.hash = `#/room/${room.code}`; }),
      on(root, 'click', '[data-a]', async (e, b) => {
        const a = b.dataset.a;
        if (a === 'cancel') timer.cancel();
        else if (a === 'toggle') player.toggle();
        else if (a === 'create') {
          if (!player.current) {
            const ids = prayerLists[0] ? await playlistTracks(prayerLists[0].id) : allTracks().map((t) => t.id);
            player.playList(ids, 0, { type: 'playlist', id: prayerLists[0]?.id ?? null, label: prayerLists[0]?.name || 'Biblioteca' }, { shuffle: !prayerLists[0] });
          }
          const code = await createRoom();
          if (code) location.hash = `#/room/${code}`;
        }
      }),
      on(root, 'click', '[data-pl]', async (e, b) => {
        const p = state.playlists.find((x) => String(x.id) === b.dataset.pl);
        try { player.playList(await playlistTracks(p.id), 0, { type: 'playlist', id: p.id, label: p.name }); } catch (err) { toastError(err); }
      }),
      on(root, 'click', '[data-cat]', (e, b) => {
        const ids = allTracks().filter((t) => String(t.categoria_id) === b.dataset.cat).map((t) => t.id);
        player.playList(ids, 0, { type: 'category', id: b.dataset.cat, label: instrumental.name }, { shuffle: true });
      }),
      on(root, 'click', '[data-log]', async (e, b) => {
        try { await api('prayer_log', { body: { minutes: Number(b.dataset.log) } }); toast(`${b.dataset.log} min registrados. Deus abençoe!`, 'success'); loadStats(); } catch (err) { toastError(err); }
      }),
      on(root, 'change', '[data-goal]', (e, s) => { setSettings({ prayerGoal: Number(s.value) }); loadStats(); }),
      listen('timer', () => {
        const card = root.querySelector('[data-timer]');
        if (!card) return;
        const hasActive = !!card.querySelector('[data-left]');
        if (hasActive !== timer.active) card.innerHTML = String(timerCard());
        else if (timer.active) {
          card.querySelector('[data-left]').textContent = timer.label;
          card.querySelector('.ring')?.style.setProperty('--v', Math.round((1 - timer.remaining / timer.total) * 100));
        }
      }),
      listen('player:state', () => { const card = root.querySelector('[data-timer]'); if (card && timer.active) card.innerHTML = String(timerCard()); }),
      listen('prayer:logged', loadStats),
      listen('room', () => { if (!root.querySelector('[data-join]') !== !!room.code) paint(); }),
    ];
    return () => offs.forEach((f) => f());
  },
};

/* --- Sala de oração -------------------------------------------------------- */
export const roomView = {
  title: 'Orar juntos',
  render(root, { code }) {
    const paint = () => {
      if (!room.code) {
        root.innerHTML = String(html`<div class="empty">${icon('groups')}<h3>Entrando na sala ${code}…</h3><div class="spinner"></div></div>`);
        return;
      }
      const d = room.data || {};
      const t = d.current_track ? track(d.current_track.id) || d.current_track : player.current;
      root.innerHTML = String(html`
        <header class="page-head center">
          <span class="kicker" style="color:var(--accent);font-weight:800;letter-spacing:.12em;font-size:12px">${room.isHost ? 'VOCÊ É O ANFITRIÃO' : 'SALA DE ORAÇÃO'}</span>
          <div class="room-code">${room.code}</div>
          <p class="text-2">${room.isHost ? 'Você controla a música e o tempo. Todos ouvem em sincronia.' : 'A música acompanha o anfitrião automaticamente.'}</p>
        </header>
        ${room.blocked ? html`<div class="card center stack" style="margin-bottom:18px"><p><b>Toque para ouvir junto</b></p><p class="text-2" style="font-size:14px">O navegador precisa de um toque seu para liberar o som.</p><button class="btn btn-primary btn-lg" data-a="unlock" type="button">${icon('volume-up')}Ouvir agora</button></div>` : ''}
        <div class="grid-2">
          <div class="card stack center">
            ${t ? html`<div style="width:min(220px,60vw);justify-self:center">${art(t, 'stack')}</div><div><h3>${t.titulo}</h3><p class="text-2">${t.artista}</p></div>` : html`<p class="text-2">Aguardando o anfitrião escolher uma música…</p>`}
            ${d.timer_remaining_seconds ? html`<span class="pill" style="justify-self:center;color:var(--gold)">${icon('timer', 'xs')} ${Math.ceil(d.timer_remaining_seconds / 60)} min de oração restantes</span>` : ''}
          </div>
          <div class="card stack">
            <div class="card-title">${icon('groups', 'sm')} ${plural(d.members_count || 1, 'pessoa orando', 'pessoas orando')}</div>
            <div class="members">${(d.members || []).map((m) => html`<div class="member ${m.is_host ? 'host' : ''}">${m.avatar ? html`<img class="avatar" src="${m.avatar}" alt="">` : html`<span class="avatar">${initials(m.nome)}</span>`}<span class="ellipsis" style="max-width:76px">${m.nome.split(' ')[0]}</span></div>`)}</div>
            <div class="row wrap" style="justify-content:center;margin-top:8px">
              <button class="btn btn-primary" data-a="invite" type="button">${icon('share')}Convidar</button>
              <button class="btn" data-a="copy" type="button">${icon('content-copy')}Copiar link</button>
              <button class="btn btn-danger" data-a="leave" type="button">${icon('logout')}${room.isHost ? 'Encerrar sala' : 'Sair'}</button>
            </div>
          </div>
        </div>`);
    };
    if (!room.code || room.code !== code.toUpperCase()) joinRoom(code).then((ok) => { if (!ok) location.hash = '#/prayer'; });
    paint();
    const offs = [
      listen('room', paint),
      on(root, 'click', '[data-a]', async (e, b) => {
        const a = b.dataset.a;
        const link = inviteLink();
        if (a === 'invite') {
          const text = `Vamos orar juntos! Entre na sala ${room.code}:`;
          if (navigator.share) navigator.share({ title: 'Orar juntos', text, url: link }).catch(() => {});
          else { navigator.clipboard?.writeText(`${text} ${link}`); toast('Convite copiado.', 'success'); }
        } else if (a === 'copy') { navigator.clipboard?.writeText(link).then(() => toast('Link copiado.', 'success')); }
        else if (a === 'leave') { await leaveRoom(); location.hash = '#/prayer'; }
        else if (a === 'unlock') unlockAudio();
      }),
    ];
    return () => offs.forEach((f) => f());
  },
};
