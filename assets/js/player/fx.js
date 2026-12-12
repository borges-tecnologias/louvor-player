/**
 * Equalizador de 5 bandas (Web Audio). Opcional e desligado por padrão:
 * no iPhone, o AudioContext é suspenso com a tela desligada e o som pararia.
 * Uma vez conectado, o <audio> passa a sair pelo grafo; "desligar" zera os ganhos.
 */
import { state, setSettings } from '../lib/store.js';
import { player, fx, logDiag } from './player.js';
import { isIOS } from '../lib/util.js';

/** Celular: o equalizador pode interromper o som com a tela apagada. */
export const isMobile = isIOS || /Android/i.test(navigator.userAgent);

export const BANDS = [
  { f: 60, type: 'lowshelf', label: '60' },
  { f: 230, type: 'peaking', label: '230' },
  { f: 910, type: 'peaking', label: '910' },
  { f: 3600, type: 'peaking', label: '3,6k' },
  { f: 14000, type: 'highshelf', label: '14k' },
];

export const PRESETS = {
  flat: { label: 'Neutro', gains: [0, 0, 0, 0, 0] },
  voice: { label: 'Voz / Pregação', gains: [-2, 1, 4, 3, 0] },
  acoustic: { label: 'Acústico', gains: [2, 1, 0, 4, 3] },
  bass: { label: 'Graves', gains: [5, 3, 0, -1, 1] },
  bright: { label: 'Brilho', gains: [-1, 0, 1, 3, 5] },
  night: { label: 'Noite (suave)', gains: [-3, -1, 1, 0, -4] },
};

let ctx = null;
let nodes = [];

export const fxReady = () => !!ctx;

export function ensureGraph() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try {
    ctx = new AC({ latencyHint: 'playback' });
    const src = ctx.createMediaElementSource(player.audio);
    nodes = BANDS.map((b) => {
      const n = ctx.createBiquadFilter();
      n.type = b.type;
      n.frequency.value = b.f;
      if (b.type === 'peaking') n.Q.value = 1.1;
      return n;
    });
    const out = nodes.reduce((prev, n) => { prev.connect(n); return n; }, src);
    out.connect(ctx.destination);
    fx.resume = () => { if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); };
    fx.state = () => ctx.state;
    // O sistema pode suspender/interromper o áudio web com a tela apagada: tenta retomar na hora.
    ctx.addEventListener('statechange', () => {
      if (ctx.state !== 'running' && player.wantsPlay) {
        logDiag('áudio web', `estado: ${ctx.state} — retomando`);
        fx.resume();
      }
    });
    document.addEventListener('visibilitychange', () => fx.resume());
    apply();
    return true;
  } catch (e) {
    console.warn('Equalizador indisponível', e);
    ctx = null;
    return false;
  }
}

export function apply() {
  if (!ctx) return;
  const gains = state.settings.eqEnabled ? state.settings.eqGains : [0, 0, 0, 0, 0];
  nodes.forEach((n, i) => n.gain.setTargetAtTime(Number(gains[i]) || 0, ctx.currentTime, 0.05));
}

export function setBand(i, value) {
  const gains = [...state.settings.eqGains];
  gains[i] = Number(value);
  setSettings({ eqGains: gains, eqPreset: 'custom' });
  apply();
}

export function setPreset(key) {
  const pr = PRESETS[key];
  if (!pr) return;
  setSettings({ eqGains: [...pr.gains], eqPreset: key });
  apply();
}

export function setEnabled(on) {
  setSettings({ eqEnabled: on });
  if (on) ensureGraph();
  apply();
  // Desligado: o som ainda passa pelo processador até a página recarregar. Recarrega assim que
  // for seguro (agora, se parado; senão na próxima pausa), para a tela apagada voltar a funcionar.
  if (!on && ctx) {
    if (!player.playing) location.reload();
    else player.audio.addEventListener('pause', () => { if (!state.settings.eqEnabled) location.reload(); }, { once: true });
  }
}

// Se o usuário já usava o equalizador, reconecta no primeiro toque.
if (state.settings.eqEnabled) {
  const once = () => { ensureGraph(); removeEventListener('pointerdown', once, true); };
  addEventListener('pointerdown', once, true);
}
