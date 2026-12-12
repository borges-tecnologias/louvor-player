// Modo Carro: botões enormes, relógio, tela sempre acesa e comandos de voz em português.
import { html, icon, on } from '../lib/dom.js';
import { allTracks, listen } from '../lib/store.js';
import { art, matchScore, norm } from '../lib/util.js';
import { player } from '../player/player.js';
import { pushOverlay, popOverlay } from '../ui/overlay.js';
import { toast } from '../ui/feedback.js';

let el = null, wakeLock = null, clock = null, rec = null, unsub = [];
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export function openCar() {
  if (el) return;
  el = document.createElement('section');
  el.className = 'car';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Modo Carro');
  document.body.append(el);
  document.documentElement.style.overflow = 'hidden';
  pushOverlay('car', close);
  render();
  on(el, 'click', '[data-c]', (e, b) => {
    const a = b.dataset.c;
    navigator.vibrate?.(15);
    if (a === 'close') popOverlay('car');
    else if (a === 'toggle') player.toggle();
    else if (a === 'next') player.next();
    else if (a === 'prev') player.prev();
    else if (a === 'shuffle') { player.setShuffle(); render(); }
    else if (a === 'voice') toggleVoice();
  });
  unsub = [listen('player:track', render), listen('player:state', render)];
  clock = setInterval(() => { const c = el?.querySelector('[data-clock]'); if (c) c.textContent = time(); }, 10000);
  navigator.wakeLock?.request('screen').then((w) => { wakeLock = w; }).catch(() => {});
  if (!player.current) player.play();
}

function close() {
  stopVoice();
  unsub.forEach((u) => u());
  clearInterval(clock);
  wakeLock?.release?.().catch(() => {});
  el?.remove();
  el = null;
  document.documentElement.style.overflow = '';
}

const time = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function render() {
  if (!el) return;
  const t = player.current;
  const playing = player.playing || player.wantsPlay;
  el.innerHTML = String(html`
    <header class="car-head">
      <button class="btn btn-lg" data-c="close" type="button">${icon('arrow-back')}Sair</button>
      <span class="clock" data-clock>${time()}</span>
    </header>
    <div class="car-now">
      ${art(t)}
      <div><h2>${t?.titulo || 'Nada tocando'}</h2><p>${t?.artista || 'Toque em ▶ para começar'}</p></div>
    </div>
    <div class="car-controls">
      <button data-c="prev" type="button" aria-label="Anterior">${icon('skip-previous-fill')}</button>
      <button class="car-play" data-c="toggle" type="button" aria-label="Tocar/Pausar">${icon(playing ? 'pause-fill' : 'play-arrow-fill')}</button>
      <button data-c="next" type="button" aria-label="Próxima">${icon('skip-next-fill')}</button>
    </div>
    <div class="stack-sm">
      <div class="car-voice-status" data-status>${SR ? 'Diga: “próxima”, “anterior”, “pausar”, “continuar” ou “tocar” + nome da música' : ''}</div>
      <div class="car-foot">
        <button class="btn btn-lg ${player.shuffle ? 'btn-primary' : ''}" data-c="shuffle" type="button">${icon('shuffle')}Aleatório</button>
        ${SR ? html`<button class="btn btn-lg ${rec ? 'mic-on' : ''}" data-c="voice" type="button">${icon(rec ? 'mic-fill' : 'mic')}${rec ? 'Ouvindo...' : 'Comando de voz'}</button>` : ''}
      </div>
    </div>`);
}

function status(msg) { const s = el?.querySelector('[data-status]'); if (s) s.textContent = msg; }

function toggleVoice() { rec ? stopVoice() : startVoice(); }

function startVoice() {
  if (!SR) return toast('Comandos de voz não são suportados neste navegador.', 'warning');
  rec = new SR();
  rec.lang = 'pt-BR';
  rec.interimResults = false;
  rec.maxAlternatives = 3;
  const wasPlaying = player.playing;
  // Abaixa a música enquanto escuta.
  player.setExtraGain(0.25);
  rec.onresult = (e) => {
    const alts = [...e.results[0]].map((r) => r.transcript);
    handle(alts);
  };
  rec.onerror = (e) => status(e.error === 'not-allowed' ? 'Permita o uso do microfone para comandos de voz.' : 'Não entendi. Tente novamente.');
  rec.onend = () => { rec = null; player.setExtraGain(1); render(); if (wasPlaying && !player.playing && !handled) player.play(); handled = false; };
  try { rec.start(); render(); status('Ouvindo...'); } catch { rec = null; }
}

let handled = false;
function stopVoice() { try { rec?.stop(); } catch { /* ignore */ } rec = null; player.setExtraGain(1); }

function handle(alts) {
  const said = norm(alts[0] || '');
  status(`“${alts[0]}”`);
  handled = true;
  if (/^(proxima|pular|avancar|seguinte)/.test(said)) return player.next();
  if (/^(anterior|voltar)/.test(said)) return player.prev();
  if (/^(pausar|pausa|parar|pare)/.test(said)) return player.pause();
  if (/^(continuar|continua|tocar|toca|play)$/.test(said)) return player.play();
  const m = said.match(/^(tocar|toca|tocar a musica|coloca|colocar|ouvir)\s+(.+)$/);
  if (m) {
    const q = m[2];
    let best = null, score = 0;
    for (const alt of alts) {
      const qq = norm(alt).replace(/^(tocar a musica|tocar|toca|coloca|colocar|ouvir)\s+/, '');
      for (const t of allTracks()) {
        const s = matchScore(qq, t);
        if (s > score) { score = s; best = t; }
      }
    }
    if (best) { player.playTrack(best.id); status(`Tocando “${best.titulo}”`); return; }
    status(`Não encontrei “${q}”.`);
    handled = false;
    return;
  }
  handled = false;
  status('Comando não reconhecido.');
}
