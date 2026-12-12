import { html, icon, on } from '../lib/dom.js';
import { state, allTracks, upsertTrack, track } from '../lib/store.js';
import { matchScore, debounce, local, plural } from '../lib/util.js';
import { api } from '../lib/api.js';
import { trackListHtml, bindTrackList } from '../ui/tracklist.js';
import { catHue } from './home.js';

export default {
  title: 'Buscar',
  render(root, { query }) {
    let q = query.get('q') || '';
    let ids = [];
    let lyricIds = [];
    let ctrl = null;
    const recentSearches = () => local.get('search.history', []);

    root.innerHTML = String(html`
      <header class="page-head"><h1>Buscar</h1></header>
      <div class="search-box" style="margin-bottom:18px">${icon('search')}
        <input class="input" type="search" placeholder="Título, artista ou um trecho da letra" value="${q}" data-q autocomplete="off" enterkeyhint="search" aria-label="Buscar">
      </div>
      <div data-results></div>`);

    const input = root.querySelector('[data-q]');
    const box = root.querySelector('[data-results]');

    const browse = () => {
      const h = recentSearches();
      box.innerHTML = String(html`
        ${h.length ? html`<section class="section" style="margin-top:0"><div class="section-head"><h2>Buscas recentes</h2><button class="link" data-clear type="button">Limpar</button></div>
          <div class="chips" style="flex-wrap:wrap;margin:0;padding:0">${h.map((s) => html`<button class="chip" data-term="${s}" type="button">${icon('history')}${s}</button>`)}</div></section>` : ''}
        <section class="section"><div class="section-head"><h2>Navegar por categorias</h2></div>
          <div class="cat-grid">${state.categories.filter((c) => c.track_count > 0).map((c) => html`<a class="cat" href="#/category/${c.id}" style="--h:${catHue(c.name)}">${c.name}<small>${plural(c.track_count, 'música', 'músicas')}</small>${icon('music-note')}</a>`)}</div>
        </section>`);
    };

    const paint = () => {
      if (!q) return browse();
      const all = [...ids, ...lyricIds.filter((id) => !ids.includes(id))];
      box.innerHTML = String(html`
        ${ids.length ? html`<p class="muted" style="font-size:13px;font-weight:600;margin-bottom:8px">${plural(ids.length, 'resultado', 'resultados')}</p>${trackListHtml(ids)}` : ''}
        ${lyricIds.filter((id) => !ids.includes(id)).length ? html`<section class="section"><div class="section-head"><h2>${icon('format-quote')} Encontrado na letra</h2></div><div data-lyric-list>${trackListHtml(lyricIds.filter((id) => !ids.includes(id)))}</div></section>` : ''}
        ${!all.length ? html`<div class="empty">${icon('search')}<h3>Nada encontrado para “${q}”</h3><p>Verifique a grafia ou tente uma parte do título, do artista ou da letra.</p></div>` : ''}`);
    };

    const local_ = () => {
      ids = q ? allTracks().map((t) => [t, matchScore(q, t)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([t]) => t.id) : [];
    };

    const remote = debounce(async () => {
      if (q.length < 3 || !navigator.onLine) return;
      ctrl?.abort();
      ctrl = new AbortController();
      const term = q;
      try {
        const res = await api('tracks', { query: { search: term }, signal: ctrl.signal });
        if (term !== q) return;
        for (const t of res) if (!track(t.id)) upsertTrack(t);
        lyricIds = res.map((t) => Number(t.id));
        paint();
      } catch { /* abortado/offline */ }
    }, 350);

    const saveHistory = debounce(() => {
      if (q.length < 3) return;
      local.set('search.history', [q, ...recentSearches().filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, 8));
    }, 1500);

    const run = () => {
      local_();
      lyricIds = [];
      paint();
      remote();
      saveHistory();
      window.history.replaceState(window.history.state, '', `#/search${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    };

    run();
    if (!q) setTimeout(() => input.focus({ preventScroll: true }), 50);

    const offs = [
      bindTrackList(root, () => [...ids, ...lyricIds.filter((id) => !ids.includes(id))], () => ({ type: 'search', id: q, label: `Busca: ${q}` })),
      on(root, 'input', '[data-q]', () => { q = input.value.trim(); run(); }),
      on(root, 'click', '[data-term]', (e, b) => { input.value = b.dataset.term; q = input.value; run(); }),
      on(root, 'click', '[data-clear]', () => { local.del('search.history'); browse(); }),
    ];
    return () => { offs.forEach((f) => f()); ctrl?.abort(); };
  },
};
