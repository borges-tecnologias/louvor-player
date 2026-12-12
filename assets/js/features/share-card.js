// Cartão de trecho da letra (1080×1350) para compartilhar no WhatsApp/Instagram.
import { html, icon, on } from '../lib/dom.js';
import { track } from '../lib/store.js';
import { trackPalette, download } from '../lib/util.js';
import { getLyrics, lyricsHtml } from './lyrics.js';
import { sheet, toast, toastError } from '../ui/feedback.js';

const STYLES = {
  art: { label: 'Capa' },
  night: { label: 'Noite', bg: ['#0b0912', '#1d1530'], ink: '#f5efe6', accent: '#e9c77b' },
  gold: { label: 'Dourado', bg: ['#2a1d06', '#0e0a03'], ink: '#fff6df', accent: '#f2cf7a' },
  dawn: { label: 'Aurora', bg: ['#f6e7d8', '#e7cfe0'], ink: '#2a1a2e', accent: '#8a4fb3' },
};
const MAX_LINES = 6;

export async function openShareCard(id) {
  const t = track(id);
  if (!t) return;
  let text = '';
  try { text = await getLyrics(t.id); } catch (e) { return toastError(e); }
  if (!text) return toast('Esta música não tem letra cadastrada.', 'warning');

  let style = 'art';
  const picked = new Set();
  const body = html`
    <p class="text-2" style="margin-bottom:12px">Toque nas linhas que deseja compartilhar (até ${MAX_LINES}).</p>
    <div class="grid-2" style="align-items:start">
      <div class="lyrics selectable" style="font-size:18px;padding:0;max-height:46dvh;overflow:auto" data-lines>${lyricsHtml(text)}</div>
      <div class="stack">
        <div class="share-preview"><canvas width="1080" height="1350" data-canvas></canvas></div>
        <div class="chips" style="margin:0;padding:0;justify-content:center">${Object.entries(STYLES).map(([k, s]) => html`<button class="chip ${k === style ? 'is-active' : ''}" data-style="${k}" type="button">${s.label}</button>`)}</div>
      </div>
    </div>`;
  sheet({
    title: 'Compartilhar trecho',
    wide: true,
    body: String(body),
    foot: String(html`<button class="btn" data-dl type="button">${icon('download')}Baixar</button><button class="btn btn-primary" data-share type="button">${icon('share')}Compartilhar</button>`),
    onOpen: (d) => {
      const canvas = d.querySelector('[data-canvas]');
      const lines = () => [...picked].sort((a, b) => a - b).map((n) => d.querySelector(`[data-line="${n}"]`)?.textContent.trim()).filter(Boolean);
      const redraw = () => draw(canvas, t, lines(), style);
      // Pré-seleciona a primeira estrofe (até o limite).
      d.querySelectorAll('.stanza:first-child .line').forEach((l, i) => { if (i < MAX_LINES && l.textContent.trim()) { picked.add(Number(l.dataset.line)); l.classList.add('is-picked'); } });
      document.fonts?.load('600 60px Fraunces').finally(redraw);
      on(d, 'click', '.line', (e, l) => {
        const n = Number(l.dataset.line);
        if (picked.has(n)) picked.delete(n);
        else if (picked.size >= MAX_LINES) return toast(`Máximo de ${MAX_LINES} linhas.`, 'warning');
        else picked.add(n);
        l.classList.toggle('is-picked', picked.has(n));
        redraw();
      });
      on(d, 'click', '[data-style]', (e, b) => {
        style = b.dataset.style;
        d.querySelectorAll('[data-style]').forEach((x) => x.classList.toggle('is-active', x === b));
        redraw();
      });
      const blob = () => new Promise((r) => canvas.toBlob(r, 'image/png'));
      const name = `${t.titulo}`.replace(/[^\p{L}\p{N} -]/gu, '').trim() || 'letra';
      d.querySelector('[data-dl]').addEventListener('click', async () => download(await blob(), `${name}.png`));
      d.querySelector('[data-share]').addEventListener('click', async () => {
        const file = new File([await blob()], `${name}.png`, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          try { await navigator.share({ files: [file], title: t.titulo, text: `${t.titulo} — ${t.artista}` }); } catch { /* cancelado */ }
        } else {
          download(file, `${name}.png`);
          toast('Imagem baixada. Compartilhe pela galeria.', 'success');
        }
      });
    },
  });
}

function draw(canvas, t, lines, styleKey) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const s = STYLES[styleKey];
  let ink = s.ink || '#ffffff', accent = s.accent || '#ffe2a6';
  ctx.clearRect(0, 0, W, H);

  if (styleKey === 'art') {
    const p = trackPalette(t);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, `hsl(${p.h1} 42% 16%)`);
    g.addColorStop(1, `hsl(${p.h2} 48% 8%)`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const orb = (x, y, r, h, sat, l, a) => {
      const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, `hsla(${h} ${sat}% ${l}% / ${a})`);
      rg.addColorStop(1, `hsla(${h} ${sat}% ${l}% / 0)`);
      ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    };
    orb(p.x1 / 100 * W, p.y1 / 100 * H, W * 0.75, p.h1, 78, 58, 0.8);
    orb(p.x2 / 100 * W, p.y2 / 100 * H, W * 0.7, p.h2, 82, 52, 0.7);
    ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(0, 0, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, s.bg[0]); g.addColorStop(1, s.bg[1]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // Aspas decorativas
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.9;
  ctx.font = 'italic 600 220px Fraunces, Georgia, serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('“', 90, 330);
  ctx.globalAlpha = 1;

  // Texto com quebra automática e ajuste de tamanho
  const maxW = W - 220;
  let size = 76, wrapped;
  const wrap = (fs) => {
    ctx.font = `500 ${fs}px Fraunces, Georgia, serif`;
    const out = [];
    for (const line of lines.length ? lines : ['Selecione as linhas da letra']) {
      let cur = '';
      for (const w of line.split(/\s+/)) {
        const test = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(test).width > maxW && cur) { out.push(cur); cur = w; } else cur = test;
      }
      out.push(cur);
    }
    return out;
  };
  do { wrapped = wrap(size); size -= 4; } while (wrapped.length * size * 1.35 > H * 0.52 && size > 38);
  size += 4;
  ctx.font = `500 ${size}px Fraunces, Georgia, serif`;
  ctx.fillStyle = ink;
  const lh = size * 1.35;
  let y = 400 + Math.max(0, (H * 0.52 - wrapped.length * lh) / 2);
  for (const l of wrapped) { ctx.fillText(l, 110, y); y += lh; }

  // Rodapé: título, artista e assinatura
  ctx.fillStyle = accent;
  ctx.fillRect(110, H - 250, 90, 6);
  ctx.fillStyle = ink;
  ctx.font = '700 44px Jakarta, system-ui, sans-serif';
  ctx.fillText(ellipsize(ctx, t.titulo, maxW), 110, H - 175);
  ctx.globalAlpha = 0.75;
  ctx.font = '500 36px Jakarta, system-ui, sans-serif';
  ctx.fillText(ellipsize(ctx, t.artista, maxW), 110, H - 122);
  ctx.globalAlpha = 0.5;
  ctx.font = '600 26px Jakarta, system-ui, sans-serif';
  ctx.fillText('Louvor Player', 110, H - 66);
  ctx.globalAlpha = 1;
}

function ellipsize(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}
