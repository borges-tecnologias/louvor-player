// Cartão de trecho da letra para compartilhar no WhatsApp/Instagram/Facebook.
// Formatos (Stories, Retrato, Quadrado, Paisagem), fundos (capa, cores da capa, temas, cores próprias),
// efeitos (luzes, raios, estrelas, ondas, granulado, vinheta, moldura, brilho) e ajustes de texto.
import { html, icon, on } from '../lib/dom.js';
import { track } from '../lib/store.js';
import { trackPalette, download } from '../lib/util.js';
import { getLyrics, lyricsHtml } from './lyrics.js';
import { sheet, toast, toastError } from '../ui/feedback.js';

const FORMATS = {
  story: { label: 'Stories', hint: '9:16', w: 1080, h: 1920 },
  portrait: { label: 'Retrato', hint: '4:5', w: 1080, h: 1350 },
  square: { label: 'Quadrado', hint: '1:1', w: 1080, h: 1080 },
  wide: { label: 'Paisagem', hint: '16:9', w: 1920, h: 1080 },
};

// bg: cores do degradê (2 ou 3); light: fundo claro (texto escuro).
const THEMES = {
  night: { label: 'Noite', bg: ['#0b0912', '#1d1530'], ink: '#f5efe6', accent: '#e9c77b' },
  gold: { label: 'Dourado', bg: ['#3a2808', '#1a1204', '#0e0a03'], ink: '#fff6df', accent: '#f2cf7a' },
  royal: { label: 'Real', bg: ['#1b2370', '#3a1c71', '#0b0b2b'], ink: '#f4f1ff', accent: '#ffd56b' },
  ocean: { label: 'Oceano', bg: ['#0a4d68', '#06263a', '#03121b'], ink: '#eaf7ff', accent: '#6fdcf7' },
  forest: { label: 'Floresta', bg: ['#1f4d2e', '#0c2417', '#06110b'], ink: '#eefbe9', accent: '#b2e68f' },
  wine: { label: 'Vinho', bg: ['#6a1329', '#2b0710', '#14030a'], ink: '#fff0f3', accent: '#ffa3ba' },
  sunset: { label: 'Pôr do sol', bg: ['#ff8a5c', '#d9467a', '#4b1d6b'], ink: '#ffffff', accent: '#ffe7a3' },
  fire: { label: 'Fogo', bg: ['#f9a03f', '#d63a1c', '#3b0b0b'], ink: '#fffaf0', accent: '#ffe08a' },
  graphite: { label: 'Grafite', bg: ['#3a3a3c', '#1c1c1e', '#0c0c0d'], ink: '#f2f2f7', accent: '#ffd60a' },
  dawn: { label: 'Aurora', bg: ['#f6e7d8', '#e7cfe0'], ink: '#2a1a2e', accent: '#8a4fb3', light: true },
  sky: { label: 'Céu', bg: ['#f7fbff', '#cfe6ff', '#a9d2ff'], ink: '#11304d', accent: '#2f7fd1', light: true },
  lavender: { label: 'Lavanda', bg: ['#fbfcdb', '#e9defa'], ink: '#3a2a5a', accent: '#7b4fd1', light: true },
  rose: { label: 'Rosa', bg: ['#ffe4e8', '#f3a6b3'], ink: '#4a1626', accent: '#b02a4f', light: true },
  mint: { label: 'Menta', bg: ['#e6fbd0', '#a8e6b8'], ink: '#173b2a', accent: '#1f7a4c', light: true },
  paper: { label: 'Papel', bg: ['#fbf6ea', '#efe4cc'], ink: '#2b2418', accent: '#a0782c', light: true },
  white: { label: 'Branco', bg: ['#ffffff', '#eef0f4'], ink: '#15171c', accent: '#5b5bd6', light: true },
};

const EFFECTS = {
  lights: 'Luzes',
  rays: 'Raios de luz',
  stars: 'Estrelas',
  waves: 'Ondas',
  glow: 'Brilho no texto',
  grain: 'Granulado',
  vignette: 'Vinheta',
  frame: 'Moldura',
};

const FONTS = {
  serif: { label: 'Clássica', css: (s) => `500 ${s}px Fraunces, Georgia, serif` },
  italic: { label: 'Itálica', css: (s) => `italic 500 ${s}px Fraunces, Georgia, serif` },
  modern: { label: 'Moderna', css: (s) => `700 ${s}px Jakarta, system-ui, sans-serif` },
  light: { label: 'Leve', css: (s) => `300 ${s}px Jakarta, system-ui, sans-serif` },
};

const MAX_LINES = 8;
const PREFS_KEY = 'ibmp3.shareCard';
const DEFAULTS = { format: 'portrait', bg: 'art', c1: '#3b1d6e', c2: '#0b0912', effects: ['lights', 'vignette'], font: 'serif', align: 'left', scale: 100, quotes: true, cover: true };

const loadPrefs = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { ...DEFAULTS }; } };
const savePrefs = (p) => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* ignore */ } };

function loadImage(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

export async function openShareCard(id) {
  const t = track(id);
  if (!t) return;
  let text = '';
  try { text = await getLyrics(t.id); } catch (e) { return toastError(e); }
  if (!text) return toast('Esta música não tem letra cadastrada.', 'warning');

  const o = loadPrefs();
  const cover = await loadImage(t.cover_art);
  if (o.bg === 'cover' && !cover) o.bg = 'art';
  const pal = trackPalette(t);
  const picked = new Set();

  const swatch = (k, label, style) => html`<button class="sc-sw ${o.bg === k ? 'is-active' : ''}" data-bg="${k}" type="button" title="${label}" aria-label="${label}" style="${style}"></button>`;
  const grad = (bg) => `background:linear-gradient(160deg,${bg.join(',')})`;
  const body = html`
    <div class="sc-grid">
      <div class="sc-preview share-preview"><canvas data-canvas></canvas></div>
      <div class="sc-side">
        <p class="text-2 sc-tip">Toque nas linhas que deseja compartilhar (até ${MAX_LINES}).</p>
        <div class="lyrics selectable sc-lines" data-lines>${lyricsHtml(text)}</div>
        <div class="sc-opts">
          <div class="sc-group"><b>Formato</b>
            <div class="sc-row">${Object.entries(FORMATS).map(([k, f]) => html`<button class="chip sc-fmt ${o.format === k ? 'is-active' : ''}" data-format="${k}" type="button"><i class="sc-ratio" style="aspect-ratio:${f.w}/${f.h}"></i>${f.label}<small>${f.hint}</small></button>`)}</div>
          </div>
          <div class="sc-group"><b>Fundo</b>
            <div class="sc-row sc-swatches">
              ${cover ? swatch('cover', 'Capa da música', `background:center/cover url('${t.cover_art.replace(/'/g, '%27')}')`) : ''}
              ${swatch('art', 'Cores da capa', `background:radial-gradient(circle at ${pal.x1}% ${pal.y1}%,hsl(${pal.h1} 78% 58%),transparent 70%),radial-gradient(circle at ${pal.x2}% ${pal.y2}%,hsl(${pal.h2} 82% 52%),transparent 70%),hsl(${pal.h2} 48% 10%)`)}
              ${Object.entries(THEMES).map(([k, th]) => swatch(k, th.label, grad(th.bg)))}
              <button class="sc-sw sc-custom ${o.bg === 'custom' ? 'is-active' : ''}" data-bg="custom" type="button" title="Cores próprias" aria-label="Cores próprias" style="${grad([o.c1, o.c2])}">${icon('palette', 'sm')}</button>
            </div>
            <div class="sc-row sc-colors" ${o.bg === 'custom' ? '' : 'hidden'} data-custom>
              <label>Cor 1 <input type="color" value="${o.c1}" data-color="c1"></label>
              <label>Cor 2 <input type="color" value="${o.c2}" data-color="c2"></label>
            </div>
          </div>
          <div class="sc-group"><b>Efeitos</b>
            <div class="sc-row">${Object.entries(EFFECTS).map(([k, label]) => html`<button class="chip ${o.effects.includes(k) ? 'is-active' : ''}" data-fx="${k}" type="button" aria-pressed="${o.effects.includes(k)}">${label}</button>`)}</div>
          </div>
          <div class="sc-group"><b>Texto</b>
            <div class="sc-row">${Object.entries(FONTS).map(([k, f]) => html`<button class="chip ${o.font === k ? 'is-active' : ''}" data-font="${k}" type="button">${f.label}</button>`)}</div>
            <div class="sc-row">
              <button class="chip ${o.align === 'left' ? 'is-active' : ''}" data-align="left" type="button">${icon('format-align-left', 'sm')}Esquerda</button>
              <button class="chip ${o.align === 'center' ? 'is-active' : ''}" data-align="center" type="button">${icon('format-align-center', 'sm')}Centro</button>
              <button class="chip ${o.quotes ? 'is-active' : ''}" data-toggle="quotes" type="button" aria-pressed="${o.quotes}">Aspas</button>
              ${cover ? html`<button class="chip ${o.cover ? 'is-active' : ''}" data-toggle="cover" type="button" aria-pressed="${o.cover}">Capa no rodapé</button>` : ''}
            </div>
            <label class="sc-range">Tamanho do texto <input type="range" min="70" max="140" step="5" value="${o.scale}" data-scale><span data-scale-v>${o.scale}%</span></label>
          </div>
        </div>
      </div>
    </div>`;

  sheet({
    title: 'Compartilhar trecho',
    wide: true,
    body: String(body),
    foot: String(html`<button class="btn btn-ghost" data-reset type="button">Restaurar padrão</button><button class="btn" data-dl type="button">${icon('download')}Baixar</button><button class="btn btn-primary" data-share type="button">${icon('share')}Compartilhar</button>`),
    onOpen: (d) => {
      const canvas = d.querySelector('[data-canvas]');
      const lines = () => [...picked].sort((a, b) => a - b).map((n) => d.querySelector(`[data-line="${n}"]`)?.textContent.trim()).filter(Boolean);
      let raf = 0;
      const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => draw(canvas, t, lines(), o, cover)); };
      const set = (patch) => { Object.assign(o, patch); savePrefs(o); redraw(); };
      const activate = (sel, b) => d.querySelectorAll(sel).forEach((x) => x.classList.toggle('is-active', x === b));

      // Pré-seleciona a primeira estrofe (até o limite).
      d.querySelectorAll('.stanza:first-child .line').forEach((l, i) => { if (i < MAX_LINES && l.textContent.trim()) { picked.add(Number(l.dataset.line)); l.classList.add('is-picked'); } });
      Promise.all(['500 60px Fraunces', 'italic 500 60px Fraunces', '700 40px Jakarta', '300 40px Jakarta'].map((f) => document.fonts?.load(f))).finally(redraw);

      on(d, 'click', '.line', (e, l) => {
        const n = Number(l.dataset.line);
        if (picked.has(n)) picked.delete(n);
        else if (picked.size >= MAX_LINES) return toast(`Máximo de ${MAX_LINES} linhas.`, 'warning');
        else picked.add(n);
        l.classList.toggle('is-picked', picked.has(n));
        redraw();
      });
      on(d, 'click', '[data-format]', (e, b) => { activate('[data-format]', b); set({ format: b.dataset.format }); });
      on(d, 'click', '[data-bg]', (e, b) => {
        activate('[data-bg]', b);
        d.querySelector('[data-custom]').hidden = b.dataset.bg !== 'custom';
        set({ bg: b.dataset.bg });
      });
      on(d, 'input', '[data-color]', (e, inp) => {
        set({ [inp.dataset.color]: inp.value });
        d.querySelector('.sc-custom').style.background = `linear-gradient(160deg,${o.c1},${o.c2})`;
      });
      on(d, 'click', '[data-fx]', (e, b) => {
        const fx = new Set(o.effects);
        fx.has(b.dataset.fx) ? fx.delete(b.dataset.fx) : fx.add(b.dataset.fx);
        b.classList.toggle('is-active', fx.has(b.dataset.fx));
        b.setAttribute('aria-pressed', fx.has(b.dataset.fx));
        set({ effects: [...fx] });
      });
      on(d, 'click', '[data-font]', (e, b) => { activate('[data-font]', b); set({ font: b.dataset.font }); });
      on(d, 'click', '[data-align]', (e, b) => { activate('[data-align]', b); set({ align: b.dataset.align }); });
      on(d, 'click', '[data-toggle]', (e, b) => {
        const k = b.dataset.toggle;
        b.classList.toggle('is-active', !o[k]);
        b.setAttribute('aria-pressed', !o[k]);
        set({ [k]: !o[k] });
      });
      on(d, 'input', '[data-scale]', (e, r) => { d.querySelector('[data-scale-v]').textContent = `${r.value}%`; set({ scale: Number(r.value) }); });
      d.querySelector('[data-reset]').addEventListener('click', () => {
        Object.assign(o, DEFAULTS, { effects: [...DEFAULTS.effects] });
        savePrefs(o);
        d.querySelectorAll('[data-format]').forEach((x) => x.classList.toggle('is-active', x.dataset.format === o.format));
        d.querySelectorAll('[data-bg]').forEach((x) => x.classList.toggle('is-active', x.dataset.bg === o.bg));
        d.querySelectorAll('[data-fx]').forEach((x) => { x.classList.toggle('is-active', o.effects.includes(x.dataset.fx)); x.setAttribute('aria-pressed', o.effects.includes(x.dataset.fx)); });
        d.querySelectorAll('[data-font]').forEach((x) => x.classList.toggle('is-active', x.dataset.font === o.font));
        d.querySelectorAll('[data-align]').forEach((x) => x.classList.toggle('is-active', x.dataset.align === o.align));
        d.querySelectorAll('[data-toggle]').forEach((x) => x.classList.toggle('is-active', !!o[x.dataset.toggle]));
        d.querySelector('[data-custom]').hidden = true;
        d.querySelector('[data-scale]').value = o.scale;
        d.querySelector('[data-scale-v]').textContent = `${o.scale}%`;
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

/* ------------------------------------------------------------------------ */
/* Desenho                                                                   */
/* ------------------------------------------------------------------------ */

/** Aleatório com semente: os efeitos ficam iguais a cada redesenho da mesma música. */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const luminance = (h) => { const [r, g, b] = hexRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d');
  const img = g.createImageData(160, 160);
  const r = rng(7);
  for (let i = 0; i < img.data.length; i += 4) { const v = r() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  return (grainTile = c);
}

function draw(canvas, t, lines, o, cover) {
  const F = FORMATS[o.format] || FORMATS.portrait;
  if (canvas.width !== F.w || canvas.height !== F.h) { canvas.width = F.w; canvas.height = F.h; }
  const ctx = canvas.getContext('2d');
  const W = F.w, H = F.h;
  const u = Math.min(W, H) / 1080;          // unidade proporcional ao formato
  const wide = W > H;
  const fx = new Set(o.effects);
  const rand = rng(Number(t.id) * 9973 + 17);
  const p = trackPalette(t);
  ctx.save();
  ctx.clearRect(0, 0, W, H);

  /* --- Fundo ---------------------------------------------------------- */
  let ink = '#ffffff', accent = '#ffe2a6', light = false;
  const linear = (stops) => {
    const g = ctx.createLinearGradient(0, 0, W * 0.45, H);
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  };
  const orb = (x, y, r, color) => {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color); rg.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
  };
  if (o.bg === 'cover' && cover) {
    // Capa desfocada (reduz e amplia: funciona em todos os navegadores) + escurecida.
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = 18;
    tmp.getContext('2d').drawImage(cover, 0, 0, 18, 18);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const side = Math.max(W, H) * 1.15;
    ctx.drawImage(tmp, (W - side) / 2, (H - side) / 2, side, side);
    ctx.fillStyle = 'rgba(0,0,0,.42)'; ctx.fillRect(0, 0, W, H);
    accent = `hsl(${p.h1} 90% 80%)`;
  } else if (o.bg === 'custom') {
    linear([o.c1, o.c2]);
    light = (luminance(o.c1) + luminance(o.c2)) / 2 > 0.45;
    ink = light ? '#14141a' : '#ffffff';
    accent = light ? 'rgba(20,20,26,.75)' : 'rgba(255,255,255,.85)';
  } else if (THEMES[o.bg]) {
    const th = THEMES[o.bg];
    linear(th.bg);
    ink = th.ink; accent = th.accent; light = !!th.light;
  } else {
    linear([`hsl(${p.h1} 42% 16%)`, `hsl(${p.h2} 48% 8%)`]);
    orb(p.x1 / 100 * W, p.y1 / 100 * H, Math.max(W, H) * 0.6, `hsla(${p.h1} 78% 58% / 0.8)`);
    orb(p.x2 / 100 * W, p.y2 / 100 * H, Math.max(W, H) * 0.55, `hsla(${p.h2} 82% 52% / 0.7)`);
    ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(0, 0, W, H);
  }
  const glowColor = light ? 'rgba(255,255,255,' : 'rgba(255,255,255,';

  /* --- Efeitos de fundo ----------------------------------------------- */
  if (fx.has('rays')) {
    ctx.save();
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const cx = W * (0.25 + rand() * 0.5), cy = -H * 0.08;
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a0 = Math.PI * (0.15 + (i / n) * 0.7) + (rand() - 0.5) * 0.08;
      const spread = 0.025 + rand() * 0.05;
      const len = Math.hypot(W, H) * 1.2;
      const g = ctx.createLinearGradient(cx, cy, cx + Math.cos(a0) * len * 0.8, cy + Math.sin(a0) * len * 0.8);
      g.addColorStop(0, `${glowColor}${light ? 0.55 : 0.22})`);
      g.addColorStop(1, `${glowColor}0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a0 - spread) * len, cy + Math.sin(a0 - spread) * len);
      ctx.lineTo(cx + Math.cos(a0 + spread) * len, cy + Math.sin(a0 + spread) * len);
      ctx.closePath(); ctx.fill();
    }
    orb(cx, cy + H * 0.05, Math.max(W, H) * 0.35, `${glowColor}${light ? 0.6 : 0.25})`);
    ctx.restore();
  }
  if (fx.has('lights')) {
    ctx.save();
    ctx.globalCompositeOperation = light ? 'source-over' : 'screen';
    for (let i = 0; i < 16; i++) {
      const x = rand() * W, y = rand() * H, r = (30 + rand() * 120) * u;
      const a = (light ? 0.35 : 0.18) + rand() * 0.2;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `${glowColor}${a})`); g.addColorStop(0.65, `${glowColor}${a * 0.5})`); g.addColorStop(1, `${glowColor}0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  if (fx.has('stars')) {
    ctx.save();
    ctx.fillStyle = light ? 'rgba(40,40,60,.35)' : '#fff';
    for (let i = 0; i < 140; i++) {
      const x = rand() * W, y = rand() * H, r = (0.8 + rand() * 2.6) * u;
      ctx.globalAlpha = 0.25 + rand() * 0.7;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    // algumas estrelas com brilho em cruz
    ctx.strokeStyle = light ? 'rgba(40,40,60,.4)' : '#fff';
    for (let i = 0; i < 7; i++) {
      const x = rand() * W, y = rand() * H * 0.7, s = (10 + rand() * 18) * u;
      ctx.globalAlpha = 0.7; ctx.lineWidth = 2 * u;
      ctx.beginPath(); ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.moveTo(x, y - s); ctx.lineTo(x, y + s); ctx.stroke();
    }
    ctx.restore();
  }
  if (fx.has('waves')) {
    ctx.save();
    for (let k = 0; k < 3; k++) {
      const base = H * (0.8 + k * 0.06), amp = (26 + k * 10) * u, len = W / (1.2 + k * 0.4), ph = rand() * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) ctx.lineTo(x, base + Math.sin(x / len * Math.PI * 2 + ph) * amp);
      ctx.lineTo(W, H); ctx.closePath();
      ctx.fillStyle = light ? `rgba(255,255,255,${0.35 - k * 0.06})` : `rgba(255,255,255,${0.07 + k * 0.025})`;
      ctx.fill();
    }
    ctx.restore();
  }
  if (fx.has('vignette')) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.62);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, light ? 'rgba(0,0,0,.18)' : 'rgba(0,0,0,.6)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (fx.has('grain')) {
    ctx.save();
    ctx.globalAlpha = light ? 0.07 : 0.09;
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = ctx.createPattern(grain(), 'repeat');
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  if (fx.has('frame')) {
    const m = 44 * u;
    ctx.save();
    ctx.strokeStyle = accent; ctx.globalAlpha = 0.55; ctx.lineWidth = 3 * u;
    ctx.beginPath(); ctx.roundRect(m, m, W - m * 2, H - m * 2, 28 * u); ctx.stroke();
    ctx.globalAlpha = 0.25; ctx.lineWidth = 1.5 * u;
    ctx.beginPath(); ctx.roundRect(m + 14 * u, m + 14 * u, W - (m + 14 * u) * 2, H - (m + 14 * u) * 2, 20 * u); ctx.stroke();
    ctx.restore();
  }

  /* --- Texto ------------------------------------------------------------ */
  const pad = (wide ? 150 : 110) * u;
  const center = o.align === 'center';
  const x0 = center ? W / 2 : pad;
  ctx.textAlign = center ? 'center' : 'left';
  ctx.textBaseline = 'alphabetic';
  const footerH = 260 * u;
  const top = (o.quotes ? 300 : 150) * u + (fx.has('frame') ? 20 * u : 0);
  const areaH = H - top - footerH - 60 * u;

  if (o.quotes) {
    ctx.fillStyle = accent; ctx.globalAlpha = 0.9;
    ctx.font = `italic 600 ${220 * u}px Fraunces, Georgia, serif`;
    ctx.fillText('“', center ? W / 2 : pad - 20 * u, 300 * u + (fx.has('frame') ? 20 * u : 0));
    ctx.globalAlpha = 1;
  }

  const maxW = W - pad * 2;
  const font = FONTS[o.font] || FONTS.serif;
  let size = Math.round(84 * u * (H / W > 1.5 ? 1.2 : 1) * (o.scale / 100)) + 4; // Stories: mais espaço vertical, letra maior
  const min = 30 * u;
  const wrap = (fs) => {
    ctx.font = font.css(fs);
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
  let wrapped;
  do { size -= 4; wrapped = wrap(size); } while (wrapped.length * size * 1.36 > areaH && size > min);
  ctx.font = font.css(size);
  const lh = size * 1.36;
  let y = top + size + Math.max(0, (areaH - wrapped.length * lh) / 2);
  ctx.save();
  if (fx.has('glow')) { ctx.shadowColor = light ? 'rgba(255,255,255,.95)' : accent; ctx.shadowBlur = 34 * u; }
  else if (!light) { ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 18 * u; ctx.shadowOffsetY = 3 * u; }
  ctx.fillStyle = ink;
  for (const l of wrapped) { ctx.fillText(l, x0, y); y += lh; }
  ctx.restore();

  /* --- Rodapé: capa, título, artista e assinatura -------------------- */
  const fy = H - footerH + (fx.has('frame') ? -10 * u : 0);
  const thumb = o.cover && cover ? (center ? 96 : 120) * u : 0;
  let tx = x0;
  const textMax = maxW - (thumb ? thumb + 30 * u : 0);
  if (thumb) {
    const bx = center ? W / 2 - thumb / 2 : pad;
    const by = center ? fy - 40 * u : fy + 30 * u;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 24 * u;
    ctx.beginPath(); ctx.roundRect(bx, by, thumb, thumb, 18 * u); ctx.fillStyle = '#000'; ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.clip();
    ctx.drawImage(cover, bx, by, thumb, thumb);
    ctx.restore();
    if (!center) tx = pad + thumb + 30 * u;
  }
  const lineY = fy;
  ctx.fillStyle = accent;
  if (!thumb) ctx.fillRect(center ? W / 2 - 45 * u : pad, lineY, 90 * u, 6 * u);
  ctx.fillStyle = ink;
  ctx.textAlign = center ? 'center' : 'left';
  const ty = !thumb ? lineY + 72 * u : center ? fy - 40 * u + thumb + 58 * u : fy + 30 * u + thumb / 2 - 14 * u;
  ctx.font = `700 ${44 * u}px Jakarta, system-ui, sans-serif`;
  ctx.fillText(ellipsize(ctx, t.titulo, textMax), tx, ty);
  ctx.globalAlpha = 0.78;
  ctx.font = `500 ${36 * u}px Jakarta, system-ui, sans-serif`;
  ctx.fillText(ellipsize(ctx, t.artista, textMax), tx, ty + 50 * u);
  ctx.globalAlpha = 0.5;
  ctx.font = `600 ${26 * u}px Jakarta, system-ui, sans-serif`;
  if (center) ctx.fillText('Louvor Player', W / 2, H - 50 * u - (fx.has('frame') ? 20 * u : 0));
  else { ctx.textAlign = 'right'; ctx.fillText('Louvor Player', W - pad, H - 56 * u - (fx.has('frame') ? 20 * u : 0)); }
  ctx.restore();
}

function ellipsize(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}
