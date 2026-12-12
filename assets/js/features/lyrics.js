// Letras: cache em memória + renderização em estrofes/linhas.
import { api } from '../lib/api.js';
import { html, raw } from '../lib/dom.js';
import { track } from '../lib/store.js';

const cache = new Map();

export async function getLyrics(id, { force = false } = {}) {
  id = Number(id);
  if (!force && cache.has(id)) return cache.get(id);
  const t = track(id);
  if (t && !t.tem_letra && !force) return '';
  let data;
  try {
    data = await api('lyrics', { query: { id } });
  } catch (e) {
    if (!navigator.onLine) throw new Error('Sem internet: esta letra ainda não foi salva no aparelho. Salve a música para ouvir offline quando estiver conectado.');
    throw e;
  }
  const text = (data?.letra || '').replace(/\r\n?/g, '\n').trim();
  cache.set(id, text);
  return text;
}

export const setLyricsCache = (id, text) => cache.set(Number(id), text);

/**
 * Baixa as letras para uso offline (o Service Worker guarda cada resposta).
 * Usado ao salvar músicas offline e para as próximas da fila.
 */
const warmed = new Set();
export async function warmLyrics(ids) {
  const todo = [].concat(ids).map(Number).filter((id) => track(id)?.tem_letra && !warmed.has(id));
  if (!todo.length || !navigator.onLine) return 0;
  let n = 0;
  const worker = async () => {
    while (todo.length && navigator.onLine) {
      const id = todo.shift();
      try {
        const data = await api('lyrics', { query: { id } });
        cache.set(id, (data?.letra || '').replace(/\r\n?/g, '\n').trim());
        warmed.add(id);
        n++;
      } catch { /* tenta de novo numa próxima vez */ }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return n;
}

/** Estrofes separadas por linha em branco; cada linha clicável (para compartilhar). */
export function lyricsHtml(text) {
  const stanzas = String(text || '').split(/\n{2,}/);
  let n = 0;
  return raw(stanzas.map((s) => String(html`<div class="stanza">${s.split('\n').map((line) => html`<span class="line" data-line="${n++}">${line || ' '}</span>`)}</div>`)).join(''));
}
