import { html, icon, raw, on } from '../lib/dom.js';
import { state, track, allTracks } from '../lib/store.js';
import { art, mosaic, greeting, verseOfDay, plural, fmtMinutes } from '../lib/util.js';
import { api } from '../lib/api.js';
import { player } from '../player/player.js';
import { playlistTracks } from '../ui/actions.js';
import { timerSheet } from '../ui/player-ui.js';
import { toastError } from '../ui/feedback.js';

const CAT_HUES = [295, 25, 158, 255, 78, 350, 200, 120, 45, 320];
export const catHue = (name) => CAT_HUES[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % CAT_HUES.length];
const CAT_ICONS = { 'Harpa Cristã': 'album', Instrumental: 'graphic-eq', Corinhos: 'groups', 'Play-back': 'mic', Internacional: 'link', Modernas: 'auto-awesome', Antigas: 'history' };

/** Joias esquecidas: músicas pouco ouvidas, variando a cada dia. */
function forgotten() {
  const day = Math.floor(Date.now() / 864e5);
  const list = allTracks().filter((t) => (t.play_count || 0) <= 3);
  return list.sort((a, b) => ((a.id * 2654435761 + day) % 1000) - ((b.id * 2654435761 + day) % 1000)).slice(0, 12);
}

export default {
  title: 'Início',
  render(root) {
    const name = (state.user?.nome || '').split(' ')[0];
    const [verse, ref] = verseOfDay();
    const recents = state.recents.map(track).filter(Boolean).slice(0, 14);
    const playlists = state.playlists.filter((p) => !p.is_smart);
    const favCount = allTracks().filter((t) => t.favorita).length;
    const gems = forgotten();
    const cur = player.current;

    const tile = (t, list) => html`<a class="tile" href="#" data-play="${t.id}" data-list="${list}">
      <div class="tile-media">${art(t, 'stack')}<span class="play-btn sm accent" aria-hidden="true">${icon('play-arrow-fill')}</span></div>
      <div><b>${t.titulo}</b><small>${t.artista}</small></div></a>`;

    root.innerHTML = String(html`
      <section class="greeting">
        <h1>${greeting()}${name ? `, ${name}` : ''}</h1>
        <p class="verse">“${verse}”<cite>${ref}</cite></p>
      </section>

      <section class="section" style="margin-top:24px">
        <div class="quick-grid">
          ${cur ? html`<button class="quick" data-a="resume" type="button">${art(cur)}<span>${player.playing ? 'Tocando agora' : 'Continuar'}: ${cur.titulo}</span></button>` : ''}
          <a class="quick" href="#/favorites"><span class="q-ico">${icon('favorite-fill')}</span><span>Favoritas<br><small class="muted">${plural(favCount, 'música', 'músicas')}</small></span></a>
          <button class="quick" data-a="shuffle-all" type="button"><span class="q-ico">${icon('shuffle')}</span><span>Tocar tudo no aleatório</span></button>
          <a class="quick" href="#/playlist/most_played"><span class="q-ico">${icon('local-fire-department')}</span><span>Mais tocadas</span></a>
          <a class="quick" href="#/playlist/recently_added"><span class="q-ico">${icon('auto-awesome')}</span><span>Adicionadas recentemente</span></a>
          <button class="quick" data-a="timer" type="button"><span class="q-ico">${icon('self-improvement')}</span><span>Iniciar tempo de oração</span></button>
          ${state.pinned?.size ? html`<a class="quick" href="#/offline"><span class="q-ico">${icon('offline-pin')}</span><span>Offline<br><small class="muted">${plural(state.pinned.size, 'música', 'músicas')}</small></span></a>` : ''}
        </div>
      </section>

      ${recents.length ? html`<section class="section">
        <div class="section-head"><h2>Ouvidas recentemente</h2></div>
        <div class="row-scroll">${recents.map((t) => tile(t, 'recents'))}</div>
      </section>` : ''}

      ${playlists.length ? html`<section class="section">
        <div class="section-head"><h2>Suas playlists</h2><a href="#/library?tab=playlists">Ver todas</a></div>
        <div class="row-scroll">${playlists.map((p) => html`<a class="tile" href="#/playlist/${p.id}">
          <div class="tile-media">${mosaic((p.preview_ids || []).map(track))}<span class="play-btn sm accent" data-play-pl="${p.id}" role="button" aria-label="Tocar ${p.name}">${icon('play-arrow-fill')}</span></div>
          <div><b>${p.name}</b><small>${plural(p.track_count, 'música', 'músicas')}</small></div></a>`)}</div>
      </section>` : ''}

      <section class="section">
        <div class="section-head"><h2>Momento de oração</h2><a href="#/prayer">Abrir</a></div>
        <div class="card" data-prayer><div class="skeleton" style="height:90px"></div></div>
      </section>

      ${gems.length ? html`<section class="section">
        <div class="section-head"><h2>Joias para redescobrir</h2><button class="link" data-a="gems" type="button">Tocar todas</button></div>
        <div class="row-scroll">${gems.map((t) => tile(t, 'gems'))}</div>
      </section>` : ''}

      <section class="section">
        <div class="section-head"><h2>Categorias</h2></div>
        <div class="cat-grid">${state.categories.filter((c) => c.track_count > 0).map((c) => html`
          <a class="cat" href="#/category/${c.id}" style="--h:${catHue(c.name)}">${c.name}<small>${plural(c.track_count, 'música', 'músicas')}</small>${icon(CAT_ICONS[c.name] || 'music-note')}</a>`)}</div>
      </section>`);

    const lists = { recents: () => recents.map((t) => t.id), gems: () => gems.map((t) => t.id) };
    const offs = [
      on(root, 'click', '[data-play]', (e, el) => {
        e.preventDefault();
        const key = el.dataset.list;
        player.playTrack(Number(el.dataset.play), lists[key](), { type: key, id: null, label: key === 'recents' ? 'Ouvidas recentemente' : 'Joias para redescobrir' });
      }),
      on(root, 'click', '[data-play-pl]', async (e, el) => {
        e.preventDefault();
        e.stopPropagation();
        const p = state.playlists.find((x) => String(x.id) === el.dataset.playPl);
        try { player.playList(await playlistTracks(p.id), 0, { type: 'playlist', id: p.id, label: p.name }); } catch (err) { toastError(err); }
      }),
      on(root, 'click', '[data-a]', (e, el) => {
        const a = el.dataset.a;
        if (a === 'resume') player.playing ? import('../ui/player-ui.js').then((m) => m.openNowPlaying()) : player.play();
        else if (a === 'shuffle-all') player.playList(state.order, 0, { type: 'library', id: null, label: 'Toda a biblioteca' }, { shuffle: true });
        else if (a === 'timer') timerSheet();
        else if (a === 'gems') player.playList(gems.map((t) => t.id), 0, { type: 'gems', id: null, label: 'Joias para redescobrir' });
      }),
    ];

    // Resumo da oração (assíncrono)
    api('prayer_stats', { query: { goal: state.settings.prayerGoal } }).then((s) => {
      const box = root.querySelector('[data-prayer]');
      if (!box) return;
      const pct = Math.min(100, Math.round((s.today_minutes / Math.max(1, s.daily_goal_minutes)) * 100));
      box.innerHTML = String(html`<div class="row" style="gap:22px;flex-wrap:wrap">
        <div class="ring-wrap"><div class="ring" style="--v:${pct};width:96px"></div><div class="ring-label"><b style="font-size:22px">${s.today_minutes}</b><small>de ${s.daily_goal_minutes} min</small></div></div>
        <div class="grow stack-sm" style="flex:1 1 200px">
          <div class="row" style="gap:18px;flex-wrap:wrap">
            <span class="pill">${icon('local-fire-department', 'xs')} ${plural(s.streak_days, 'dia seguido', 'dias seguidos')}</span>
            <span class="pill">${icon('schedule', 'xs')} ${fmtMinutes(s.week_total_minutes)} nesta semana</span>
          </div>
          <p class="text-2" style="font-size:14px">${s.today_minutes >= s.daily_goal_minutes ? 'Meta de hoje alcançada. Glória a Deus!' : s.streak_days ? 'Continue firme: mantenha sua sequência hoje.' : 'Que tal começar um tempo de oração agora?'}</p>
          <div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn btn-sm btn-primary" data-a="timer" type="button">${icon('timer')}Iniciar</button><a class="btn btn-sm" href="#/prayer">Estatísticas</a></div>
        </div></div>`);
    }).catch(() => { const box = root.querySelector('[data-prayer]'); if (box) box.innerHTML = String(html`<p class="muted">${icon('wifi-off', 'sm')} Estatísticas indisponíveis offline.</p>`); });

    return () => offs.forEach((f) => f());
  },
};

export { raw };
