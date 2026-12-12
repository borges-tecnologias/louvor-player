// Formatação, busca tolerante, capas generativas e pequenas utilidades.
import { raw, escape } from './dom.js';

export const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/i.test(navigator.userAgent);
export const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtDuration(sec) {
  sec = Math.round(Number(sec) || 0);
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  if (h) return `${h} h ${m ? `${m} min` : ''}`.trim();
  return `${Math.max(m, sec > 0 ? 1 : 0)} min`;
}

export function fmtMinutes(min) {
  min = Math.round(Number(min) || 0);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Normaliza para comparação: minúsculas, sem acentos e sem pontuação. */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Pontuação de relevância tolerante a acentos e a erros de digitação leves.
 * Retorna 0 quando não há correspondência.
 */
export function matchScore(query, track) {
  const q = norm(query);
  if (!q) return 1;
  const title = track._nt ??= norm(track.titulo);
  const artist = track._na ??= norm(track.artista);
  const extra = track._nx ??= norm(`${track.album} ${track.categoria}`);
  let score = 0;
  if (title === q) score += 100;
  else if (title.startsWith(q)) score += 70;
  else if (title.includes(q)) score += 50;
  if (artist.startsWith(q)) score += 40;
  else if (artist.includes(q)) score += 30;
  if (extra.includes(q)) score += 10;
  if (score) return score;
  // Todas as palavras presentes em qualquer ordem.
  const words = q.split(' ');
  const hay = `${title} ${artist} ${extra}`;
  if (words.every((w) => hay.includes(w))) return 25;
  // Tolerância a 1 erro por palavra (≥ 4 letras).
  const tokens = hay.split(' ');
  const fuzzy = words.every((w) => w.length < 4 ? hay.includes(w) : tokens.some((t) => Math.abs(t.length - w.length) <= 1 && lev1(t, w)));
  return fuzzy ? 12 : 0;
}

function lev1(a, b) {
  if (a === b) return true;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function throttle(fn, ms = 250) {
  let last = 0, t;
  return (...a) => {
    const now = Date.now();
    clearTimeout(t);
    if (now - last >= ms) { last = now; fn(...a); } else t = setTimeout(() => { last = Date.now(); fn(...a); }, ms - (now - last));
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const haptic = (ms = 8) => { try { navigator.vibrate?.(ms); } catch { /* sem suporte */ } };

/* --- Capas generativas (mesmo algoritmo do servidor: app/lib/media.php) --- */
const enc = new TextEncoder();
export function artworkSeed(artist, title) {
  const bytes = enc.encode(`${String(artist ?? '').trim().toLowerCase()}|${String(title ?? '').trim().toLowerCase()}`);
  let h = 0x811c9dc5;
  for (const b of bytes) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export function palette(seed) {
  seed = typeof seed === 'string' ? parseInt(seed, 16) >>> 0 : seed >>> 0;
  const h1 = seed % 360;
  return {
    h1, h2: (h1 + 35 + ((seed >>> 9) % 90)) % 360,
    x1: 18 + ((seed >>> 3) % 40), y1: 16 + ((seed >>> 11) % 36),
    x2: 52 + ((seed >>> 15) % 36), y2: 54 + ((seed >>> 19) % 34),
  };
}

export function trackPalette(t) {
  return t._pal ??= palette(t.artwork_seed || artworkSeed(t.artista, t.titulo));
}

/** HTML da capa: imagem real quando existe, senão a capa generativa em CSS. */
export function art(t, cls = '') {
  if (!t) return raw(`<div class="art ${cls}"></div>`);
  const p = trackPalette(t);
  const style = `--h1:${p.h1};--h2:${p.h2};--x1:${p.x1}%;--y1:${p.y1}%;--x2:${p.x2}%;--y2:${p.y2}%`;
  const img = t.cover_art ? `<img src="${escape(t.cover_art)}" alt="" loading="lazy" decoding="async" onerror="this.parentNode.classList.remove('has-img');this.remove()">` : '';
  return raw(`<div class="art ${t.cover_art ? 'has-img' : ''} ${cls}" style="${style}">${img}</div>`);
}

export function mosaic(tracks) {
  const list = tracks.filter(Boolean).slice(0, 4);
  if (list.length < 4) return art(list[0], 'stack');
  return raw(`<div class="mosaic">${list.map((t) => art(t)).join('')}</div>`);
}

/** Embaralhamento inteligente: evita o mesmo artista em sequência. */
export function smartShuffle(ids, artistOf, keepFirst = null) {
  const pool = ids.filter((id) => id !== keepFirst);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const out = keepFirst != null ? [keepFirst] : [];
  while (pool.length) {
    const lastArtist = out.length ? norm(artistOf(out[out.length - 1])) : null;
    let k = pool.findIndex((id) => norm(artistOf(id)) !== lastArtist);
    if (k < 0) k = 0;
    out.push(pool.splice(k, 1)[0]);
  }
  return out;
}

export function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

const VERSES = [
  ['Cantai ao Senhor um cântico novo, porque ele tem feito maravilhas.', 'Salmos 98:1'],
  ['Tudo quanto tem fôlego louve ao Senhor. Aleluia!', 'Salmos 150:6'],
  ['Orai sem cessar.', '1 Tessalonicenses 5:17'],
  ['Aquietai-vos e sabei que eu sou Deus.', 'Salmos 46:10'],
  ['O Senhor é o meu pastor; nada me faltará.', 'Salmos 23:1'],
  ['Entrai pelas portas dele com gratidão, e em seus átrios com louvor.', 'Salmos 100:4'],
  ['Clama a mim, e responder-te-ei.', 'Jeremias 33:3'],
  ['Louvarei ao Senhor em todo o tempo; o seu louvor estará continuamente na minha boca.', 'Salmos 34:1'],
  ['Não andeis ansiosos de coisa alguma; em tudo, porém, sejam conhecidas diante de Deus as vossas petições.', 'Filipenses 4:6'],
  ['Falando entre vós em salmos, e hinos, e cânticos espirituais, cantando e salmodiando ao Senhor no vosso coração.', 'Efésios 5:19'],
  ['Deus é o nosso refúgio e fortaleza, socorro bem presente na angústia.', 'Salmos 46:1'],
  ['Os que esperam no Senhor renovarão as suas forças.', 'Isaías 40:31'],
  ['Achegue-se a Deus, e ele se achegará a vós.', 'Tiago 4:8'],
  ['Tu és o meu Deus; de madrugada te buscarei.', 'Salmos 63:1'],
];
export function verseOfDay(date = new Date()) {
  const day = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / 864e5);
  return VERSES[day % VERSES.length];
}

export function relativeDate(str) {
  if (!str) return '';
  const d = new Date(String(str).replace(' ', 'T'));
  const diff = (Date.now() - d) / 1000;
  if (diff < 60) return 'agora';
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 7) return `há ${Math.floor(diff / 86400)} d`;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

/** Armazenamento local com namespace e JSON. */
export const local = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(`ibmp3.${key}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`ibmp3.${key}`, JSON.stringify(value)); } catch { /* cota cheia */ }
  },
  del(key) { try { localStorage.removeItem(`ibmp3.${key}`); } catch { /* ignore */ } },
};

export function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

export function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
