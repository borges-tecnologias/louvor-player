/**
 * Motor de reprodução — projetado para tocar com a TELA DESLIGADA (Android e iPhone).
 *
 * Princípios:
 *  • Um único <audio> "abençoado" pelo primeiro toque do usuário; a troca de faixa
 *    acontece de forma síncrona dentro do evento `ended` (o sistema não suspende a sessão).
 *  • Nada de áudio silencioso "keep-alive" (ele roubava os controles da tela de bloqueio no iOS).
 *  • Web Audio (equalizador) é opcional: no iPhone o AudioContext é suspenso com a tela
 *    desligada, então ele fica desligado por padrão.
 *  • A próxima faixa é baixada antecipadamente pelo Service Worker; com a tela apagada o
 *    Android costuma restringir a rede, e a faixa já estará no cache.
 *  • Media Session completa (capa, anterior/próxima, arrastar a barra na tela de bloqueio).
 *  • Recuperação automática de erros de rede, com novas tentativas e pulo para faixas offline.
 */
import { state, track, emit, pushRecent } from '../lib/store.js';
import { api, streamUrl, artworkUrl } from '../lib/api.js';
import { local, clamp, smartShuffle, isIOS, throttle } from '../lib/util.js';
import { toast } from '../ui/feedback.js';

const audio = document.getElementById('audio');
audio.preload = 'auto';
audio.setAttribute('playsinline', '');
audio.setAttribute('webkit-playsinline', '');
audio.setAttribute('x-webkit-airplay', 'allow');

const TARGET_LUFS = -14;

/* --- Diagnóstico: últimos eventos de reprodução (Ajustes → Diagnóstico) ------ */
const diag = local.get('diag', []);
export function logDiag(type, detail = '') {
  diag.push({ t: Date.now(), type, detail: String(detail).slice(0, 160), vis: document.visibilityState[0], net: navigator.onLine ? 1 : 0 });
  if (diag.length > 80) diag.splice(0, diag.length - 80);
  local.set('diag', diag);
}
export const diagLog = () => diag.slice();
export const clearDiag = () => { diag.length = 0; local.set('diag', diag); };
/** Versão deste arquivo do player (confirma no diagnóstico se o celular já atualizou). */
export const PLAYER_BUILD = new URL(import.meta.url).searchParams.get('v') || 'dev';
/** Pausa pedida pelo próprio app (botão, tela de bloqueio, fim da fila) — para distinguir das pausas do sistema. */
let ownPause = false;
const ms = 'mediaSession' in navigator ? navigator.mediaSession : null;

const p = {
  queue: [],            // ids na ordem de reprodução
  original: null,       // ordem original (quando o aleatório está ativo)
  index: -1,
  context: { type: 'library', id: null, label: 'Biblioteca' },
  shuffle: false,
  repeat: 'off',        // off | all | one
  want: false,          // o usuário quer que esteja tocando
  loading: false,
  pendingStart: null,
  failCount: 0,
  lastTransition: 0,
  userVolume: local.get('volume', 1),
  extraGain: 1,         // usado pelo fade do tempo de oração
  fadeGain: 1,          // transição suave entre faixas
  listened: 0,
  lastTick: 0,
  counted: false,
  stallTimer: null,
  transitioning: false,
};

export const player = {
  get audio() { return audio; },
  get current() { return track(p.queue[p.index]); },
  get currentId() { return p.queue[p.index] ?? null; },
  get queue() { return p.queue; },
  get index() { return p.index; },
  get context() { return p.context; },
  get shuffle() { return p.shuffle; },
  get repeat() { return p.repeat; },
  get playing() { return !audio.paused && !audio.ended; },
  get wantsPlay() { return p.want; },
  get loading() { return p.loading; },
  get time() { return audio.currentTime || 0; },
  get duration() { return effectiveDuration(); },
  get volume() { return p.userVolume; },

  /** Toca uma lista a partir de um índice, com contexto (playlist, categoria...). */
  playList(ids, start = 0, context = null, { shuffle = null } = {}) {
    ids = ids.map(Number).filter((id) => state.tracks.has(id));
    if (!ids.length) return toast('Nenhuma música disponível para tocar.', 'warning');
    if (context) p.context = context;
    const useShuffle = shuffle ?? p.shuffle;
    p.shuffle = useShuffle;
    const first = ids[clamp(start, 0, ids.length - 1)];
    if (useShuffle) {
      p.original = ids;
      p.queue = smartShuffle(ids, (id) => track(id)?.artista, shuffle === true && start === 0 ? null : first);
      load(shuffle === true && start === 0 ? 0 : 0, { autoplay: true });
    } else {
      p.original = null;
      p.queue = ids;
      load(clamp(start, 0, ids.length - 1), { autoplay: true });
    }
    emitQueue();
  },

  /** Toca uma faixa; se ela está na lista visível, essa lista vira a fila. */
  playTrack(id, list = null, context = null) {
    id = Number(id);
    if (list?.length) {
      const i = list.indexOf(id);
      return player.playList(list, i < 0 ? 0 : i, context);
    }
    const i = p.queue.indexOf(id);
    if (i >= 0) return load(i, { autoplay: true });
    p.queue.splice(p.index + 1, 0, id);
    load(p.index + 1, { autoplay: true });
    emitQueue();
  },

  playNext(ids) {
    ids = [].concat(ids).map(Number).filter((id) => state.tracks.has(id) && id !== player.currentId);
    if (!ids.length) return;
    if (p.index < 0) return player.playList(ids, 0);
    p.queue = p.queue.filter((id, i) => i <= p.index || !ids.includes(id));
    p.queue.splice(p.index + 1, 0, ...ids);
    if (p.original) p.original.push(...ids.filter((id) => !p.original.includes(id)));
    emitQueue();
    schedulePrefetch();
    toast(ids.length > 1 ? `${ids.length} músicas tocarão a seguir.` : 'Tocará a seguir.', 'success');
  },

  addToQueue(ids) {
    ids = [].concat(ids).map(Number).filter((id) => state.tracks.has(id));
    if (!ids.length) return;
    if (p.index < 0) return player.playList(ids, 0);
    p.queue.push(...ids);
    p.original?.push(...ids);
    emitQueue();
    toast(ids.length > 1 ? `${ids.length} músicas adicionadas à fila.` : 'Adicionada à fila.', 'success');
  },

  removeAt(i) {
    if (i === p.index || i < 0 || i >= p.queue.length) return;
    const [id] = p.queue.splice(i, 1);
    if (i < p.index) p.index--;
    if (p.original) p.original = p.original.filter((x) => x !== id);
    emitQueue();
    persist();
  },

  move(from, to) {
    if (from === to || from < 0 || to < 0 || from >= p.queue.length || to >= p.queue.length) return;
    const [id] = p.queue.splice(from, 1);
    p.queue.splice(to, 0, id);
    if (p.index === from) p.index = to;
    else if (from < p.index && to >= p.index) p.index--;
    else if (from > p.index && to <= p.index) p.index++;
    emitQueue();
    schedulePrefetch();
    persist();
  },

  /**
   * A música atual também está nesta lista: passa a usar a lista como fila (e o contexto),
   * sem reiniciar a música. Ex.: tocando de "Mais tocadas", tocar a mesma música dentro de outra playlist.
   */
  adoptList(ids, context) {
    const cur = player.currentId;
    ids = ids.map(Number).filter((id) => state.tracks.has(id));
    const i = ids.indexOf(cur);
    if (cur == null || i < 0) return false;
    p.queue = ids;
    p.original = null;
    p.shuffle = false;
    p.index = i;
    if (context) p.context = context;
    emitQueue();
    emitState();
    emit('player:track', player.current);
    schedulePrefetch();
    persist();
    return true;
  },

  jumpTo(i) { if (i >= 0 && i < p.queue.length) load(i, { autoplay: true }); },

  play() {
    if (p.index < 0) {
      const ids = state.order;
      if (ids.length) player.playList(ids, 0, { type: 'library', id: null, label: 'Biblioteca' }, { shuffle: true });
      return;
    }
    p.want = true;
    fx.resume?.();
    const pr = audio.play();
    pr?.catch?.((e) => onPlayError(e));
    emitState();
  },

  pause(reason = 'usuário') {
    p.want = false;
    ownPause = true;
    logDiag('pausa', reason);
    audio.pause();
    emitState();
    persist();
  },

  toggle() { player.playing || p.loading && p.want ? player.pause('botão do app') : player.play(); },

  next(auto = false) { advance(1, auto); },

  prev() {
    if (audio.currentTime > 4 || p.index <= 0 && p.repeat !== 'all') {
      player.seek(introStart());
      return;
    }
    advance(-1, false);
  },

  seek(sec) {
    if (!Number.isFinite(sec)) return;
    const d = audio.duration;
    audio.currentTime = clamp(sec, 0, Number.isFinite(d) ? d - 0.25 : sec);
    updatePosition();
    emit('player:seek', audio.currentTime);
  },

  seekBy(delta) { player.seek(audio.currentTime + delta); },

  setShuffle(on) {
    on = on ?? !p.shuffle;
    p.shuffle = on;
    const cur = player.currentId;
    if (on) {
      p.original = [...p.queue];
      p.queue = smartShuffle(p.queue, (id) => track(id)?.artista, cur);
      p.index = cur != null ? 0 : -1;
    } else if (p.original) {
      p.queue = p.original;
      p.original = null;
      p.index = cur != null ? p.queue.indexOf(cur) : -1;
    }
    emitQueue();
    emitState();
    schedulePrefetch();
    persist();
  },

  cycleRepeat() {
    p.repeat = p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off';
    audio.loop = false; // tratado manualmente (mantém o "ended" sob controle)
    emitState();
    schedulePrefetch();
    persist();
    return p.repeat;
  },

  setVolume(v) {
    p.userVolume = clamp(v, 0, 1);
    local.set('volume', p.userVolume);
    applyVolume();
    emit('player:volume', p.userVolume);
  },

  /** Ganho extra (0–1), usado no fade-out do tempo de oração. */
  setExtraGain(g) { p.extraGain = clamp(g, 0, 1); applyVolume(); },

  /** Substitui a faixa atual por outra (usado na sincronização das salas de oração). */
  loadTrack(id, { autoplay = true, startAt = null, context = null } = {}) {
    id = Number(id);
    if (!state.tracks.has(id)) return false;
    if (context) p.context = context;
    let i = p.queue.indexOf(id);
    if (i < 0) { p.queue.splice(p.index + 1, 0, id); i = p.index + 1; emitQueue(); }
    load(i, { autoplay, startAt });
    return true;
  },

  restore() {
    const saved = local.get('player');
    if (!saved?.queue?.length) return;
    p.queue = saved.queue.map(Number).filter((id) => state.tracks.has(id));
    p.original = saved.original?.map(Number).filter((id) => state.tracks.has(id)) || null;
    p.shuffle = !!saved.shuffle;
    p.repeat = saved.repeat || 'off';
    p.context = saved.context || p.context;
    const i = p.queue.indexOf(Number(saved.currentId));
    if (i < 0 && !p.queue.length) return;
    load(i >= 0 ? i : 0, { autoplay: false, startAt: i >= 0 ? saved.time : null });
    emitQueue();
  },

  refreshMetadata() { const t = player.current; if (t) { updateMediaSession(t); emit('player:track', t); } },
  applyVolume: () => applyVolume(),
};

/* --- Músicas salvas tocam DIRETO do aparelho (blob:), sem o Service Worker ---------
 * Com a tela apagada, o Android pode adormecer o Service Worker no meio da música; o
 * player ficava esperando dados e a página era congelada. Com um endereço blob: o
 * próprio player lê o arquivo do armazenamento do aparelho, sem depender de mais nada.
 * Mantemos abertos só a atual e as 2 próximas (o resto é liberado).
 * ------------------------------------------------------------------------------ */
const blobs = new Map(); // id -> blob: URL
async function prepareBlob(id) {
  if (blobs.has(id)) return blobs.get(id);
  if (!state.cached.has(id) || !('caches' in window)) return null;
  try {
    const res = await caches.match(streamUrl(id));
    if (!res || !res.ok) return null;
    const blob = await res.blob();
    if (blob.size < 2048) return null;
    if (blobs.has(id)) return blobs.get(id);
    const u = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'audio/mpeg' }));
    blobs.set(id, u);
    return u;
  } catch { return null; }
}
/** Próximas faixas que provavelmente tocarão (respeitando repetir). */
function upcoming(count = 2) {
  const n = p.queue.length;
  const out = [];
  for (let k = 1; k <= n && out.length < count; k++) {
    const j = p.index + k;
    if (j >= n && p.repeat !== 'all') break;
    const id = p.queue[j % n];
    if (id != null && id !== player.currentId && (navigator.onLine || state.cached.has(id))) out.push(id);
  }
  return out;
}
let preparing = null;
async function prepareAround() {
  const cur = player.currentId;
  const want = [cur, ...upcoming(2)].filter((id) => id != null);
  for (const id of want) await prepareBlob(id);
  for (const [id, u] of blobs) {
    if (!want.includes(id) && !(audio.src === u)) { URL.revokeObjectURL(u); blobs.delete(id); }
  }
}
function scheduleBlobs() { if (!preparing) preparing = prepareAround().finally(() => { preparing = null; }); }
const srcFor = (id) => blobs.get(id) || streamUrl(id);
const srcKind = () => (audio.src.startsWith('blob:') ? 'aparelho' : navigator.onLine ? 'internet' : 'service worker');

/* ------------------------------------------------------------------------ */

function load(i, { autoplay = true, startAt = null } = {}) {
  const id = p.queue[i];
  const t = track(id);
  if (!t) return;
  const changed = p.queue[p.index] !== id || !audio.src;
  p.index = i;
  p.earlyFor = null;
  p.failCount = 0;
  p.counted = false;
  p.listened = 0;
  p.fadeGain = state.settings.crossfade > 0 && !isIOS && autoplay && changed ? 0.0001 : 1;
  p.pendingStart = startAt ?? introStart(t);
  p.lastTransition = Date.now();
  p.want = autoplay;
  p.loading = true;

  // Troca síncrona da fonte — essencial para continuar em segundo plano.
  // Música salva já preparada: toca do aparelho (blob:), sem depender do Service Worker.
  if (!audio.paused) ownPause = true; // a troca de src gera um "pause" que não é do usuário
  audio.src = srcFor(t.id);
  logDiag('faixa', `${t.titulo} (${srcKind()})`);
  applyVolume();
  updateMediaSession(t);
  if (autoplay) {
    fx.resume?.();
    const pr = audio.play();
    pr?.catch?.((e) => onPlayError(e));
    pushRecent(t.id);
  } else {
    audio.load();
  }
  emit('player:track', t);
  emitState();
  persist();
  setTimeout(schedulePrefetch, 4000);
  scheduleBlobs();
}

function introStart(t = player.current) {
  return state.settings.skipSilence && t?.intro_end > 0.6 ? Math.max(0, t.intro_end - 0.15) : 0;
}

function effectiveEnd(t = player.current) {
  const d = audio.duration;
  if (!Number.isFinite(d) || d <= 0) return Number(t?.duracao) || 0;
  if (state.settings.skipSilence && t?.outro_start > 0 && d - t.outro_start > 1.5 && t.outro_start > d * 0.5) return t.outro_start + 0.4;
  return d;
}

function effectiveDuration() {
  const d = audio.duration;
  return Number.isFinite(d) && d > 0 ? d : Number(player.current?.duracao) || 0;
}

function nextIndex(dir, auto) {
  const n = p.queue.length;
  if (!n) return -1;
  if (auto && p.repeat === 'one') return p.index;
  let i = p.index + dir;
  if (i >= n || i < 0) {
    if (p.repeat === 'all' || !auto) i = (i + n) % n;
    else return -1;
  }
  // Offline: pula para a próxima faixa disponível no aparelho.
  if (!navigator.onLine) {
    for (let k = 0; k < n; k++) {
      const j = (i + k * dir + n * 2) % n;
      if (state.cached.has(p.queue[j]) && (j !== p.index || p.repeat === 'all')) return j;
    }
    return -1;
  }
  return i;
}

/** Sem internet e sem nada salvo na fila: continua com as outras músicas salvas no aparelho. */
function offlineFallback() {
  const saved = state.order.filter((id) => state.cached.has(id) && id !== player.currentId);
  if (!saved.length) return false;
  const ids = smartShuffle(saved, (id) => track(id)?.artista, null);
  logDiag('offline', `fila sem músicas salvas: tocando ${ids.length} salvas no aparelho`);
  p.context = { type: 'offline', id: null, label: 'Salvas no aparelho' };
  p.original = null;
  p.queue = ids;
  load(0, { autoplay: true });
  emitQueue();
  toast('Sem internet: continuando com as músicas salvas no aparelho.', 'info');
  return true;
}

function advance(dir, auto) {
  const i = nextIndex(dir, auto);
  if (i < 0) {
    if (auto && !navigator.onLine && offlineFallback()) return;
    if (auto) {
      logDiag('fim', navigator.onLine ? 'fim da fila' : 'sem internet e sem músicas salvas');
      ownPause = true;
      p.want = false;
      audio.pause();
      if (!navigator.onLine) toast('Sem internet e sem músicas offline na fila.', 'warning');
      emit('player:end');
      emitState();
    }
    return;
  }
  if (auto && i === p.index) {
    p.earlyFor = null; // repetir esta: libera a troca antecipada para a próxima volta
    audio.currentTime = introStart();
    audio.play().catch(onPlayError);
    return;
  }
  load(i, { autoplay: auto ? true : p.want || player.playing || true });
}

function onPlayError(e) {
  if (e?.name === 'AbortError') return; // troca de faixa interrompeu o play anterior: normal
  if (e?.name === 'NotAllowedError') {
    p.want = false;
    p.loading = false;
    emitState();
    return;
  }
}

function applyVolume() {
  const t = player.current;
  let norm = 1;
  if (state.settings.normalize && t?.loudness != null) norm = clamp(10 ** ((TARGET_LUFS - Number(t.loudness)) / 20), 0.3, 1);
  const v = clamp(p.userVolume * norm * p.extraGain * p.fadeGain, 0, 1);
  if (Math.abs(audio.volume - v) > 0.001) audio.volume = v;
}

/* --- Eventos do elemento de áudio ---------------------------------------- */
audio.addEventListener('loadedmetadata', () => {
  if (p.pendingStart && p.pendingStart > 0 && p.pendingStart < audio.duration - 1) {
    try { audio.currentTime = p.pendingStart; } catch { /* ignore */ }
  }
  p.pendingStart = null;
  updatePosition();
  emit('player:time');
});

audio.addEventListener('playing', () => {
  if (p.loading) logDiag('tocando', `${player.current?.titulo || ''} (${srcKind()})`);
  scheduleBlobs();
  p.loading = false;
  p.failCount = 0;
  p.lastTick = performance.now();
  clearTimeout(p.stallTimer);
  if (ms) ms.playbackState = 'playing';
  updatePosition();
  emitState();
});

audio.addEventListener('pause', () => {
  const mine = ownPause;
  ownPause = false;
  // Fim de faixa ou troca de fonte com o usuário querendo ouvir: a sessão de mídia continua
  // "tocando" (o Android mantém a aba protegida e os controles na tela de bloqueio).
  const transition = p.want && (audio.ended || mine);
  if (ms && !transition) ms.playbackState = 'paused';
  if (!mine && !audio.ended) logDiag('pausa do sistema', `${document.visibilityState === 'hidden' ? 'tela apagada/app em segundo plano' : 'app visível'}${fx.state ? ` • áudio web: ${fx.state()}` : ''}`);
  // No iPhone, às vezes o sistema pausa logo após a troca de faixa em segundo plano:
  // se o usuário não pediu pausa, tentamos retomar uma vez.
  if (p.want && !audio.ended && Date.now() - p.lastTransition < 1500 && !p.transitioning) {
    p.transitioning = true;
    setTimeout(() => { p.transitioning = false; }, 1600);
    audio.play().catch(() => { p.want = false; emitState(); });
    return;
  }
  if (!audio.ended && Date.now() - p.lastTransition > 1500) p.want = false;
  emitState();
  persist();
});

audio.addEventListener('waiting', () => {
  p.loading = true;
  emitState();
  const cur = player.current;
  logDiag('aguardando dados', `${cur?.titulo || ''} em ${Math.floor(audio.currentTime)} s (${srcKind()})`);
  // Travou lendo pelo Service Worker, mas a música está no aparelho: troca na hora para o blob.
  if (cur && !audio.src.startsWith('blob:') && blobs.has(cur.id)) {
    logDiag('recuperação', 'trocando para leitura direta do aparelho');
    reloadAt(audio.currentTime);
    return;
  }
  clearTimeout(p.stallTimer);
  p.stallTimer = setTimeout(() => {
    const t = player.current;
    if (p.want && audio.readyState < 3 && (navigator.onLine || (t && state.cached.has(t.id)))) {
      logDiag('travou', `${t?.titulo || ''} — recarregando em ${Math.floor(audio.currentTime)} s`);
      reloadAt(audio.currentTime);
    }
  }, 12000);
});
audio.addEventListener('stalled', () => {
  if (p.want) logDiag('rede lenta', `${player.current?.titulo || ''} (${srcKind()})`);
});
audio.addEventListener('canplay', () => { if (p.loading && audio.paused && !p.want) { p.loading = false; emitState(); } });

audio.addEventListener('ended', () => {
  // Troca imediata e síncrona: mantém a sessão de mídia ativa com a tela desligada.
  advance(1, true);
});

audio.addEventListener('error', () => {
  if (!audio.src || !audio.error) return;
  const t = player.current;
  if (!t) return;
  p.loading = false;
  logDiag('erro', `${t.titulo}: código ${audio.error.code} (${srcKind()})`);
  if (audio.src.startsWith('blob:')) {
    // Arquivo do aparelho com problema: descarta e tenta pelo caminho normal.
    const u = blobs.get(t.id);
    if (u) { blobs.delete(t.id); URL.revokeObjectURL(u); }
    reloadAt(audio.currentTime || p.pendingStart || 0);
    return;
  }
  if (!navigator.onLine && (!state.cached.has(t.id) || p.failCount >= 1)) {
    // Sem internet: se a música não está (ou deixou de estar) no aparelho, pula para a próxima salva.
    state.cached.delete(t.id);
    toast(`“${t.titulo}” não está salva offline. Pulando...`, 'warning');
    advance(1, true);
    return;
  }
  p.failCount++;
  if (p.failCount <= 3) {
    const at = audio.currentTime || p.pendingStart || 0;
    setTimeout(() => { if (player.currentId === t.id) reloadAt(at); }, [1000, 3000, 6000][p.failCount - 1]);
  } else {
    logDiag('erro', `${t.titulo}: desistiu após 3 tentativas`);
    toast(`Não foi possível tocar “${t.titulo}”.`, 'error');
    advance(1, true);
  }
});

function reloadAt(time) {
  const t = player.current;
  if (!t) return;
  p.pendingStart = time;
  p.lastTransition = Date.now(); // o "pause" gerado pela troca de src não pode cancelar a reprodução
  if (!audio.paused) ownPause = true;
  audio.src = srcFor(t.id);
  if (p.want) audio.play().catch(onPlayError);
}

const persistThrottled = throttle(() => persist(), 5000);
const timeThrottled = throttle(() => emit('player:time'), 250);

audio.addEventListener('timeupdate', () => {
  const now = performance.now();
  const t = player.current;
  if (!t) return;
  if (player.playing) {
    const dt = (now - p.lastTick) / 1000;
    if (dt > 0 && dt < 5) p.listened += dt;
  }
  p.lastTick = now;

  // Conta a reprodução após 30 s (ou metade da música).
  if (!p.counted && p.listened >= Math.min(30, (effectiveDuration() || 60) * 0.5)) {
    p.counted = true;
    t.play_count = (t.play_count || 0) + 1;
    api('increment_play_count', { body: { song_id: t.id } }).catch(() => {});
  }

  // Pulo de silêncio final + transição suave.
  const end = effectiveEnd(t);
  const cf = isIOS ? 0 : Number(state.settings.crossfade) || 0;
  if (end > 0 && p.repeat !== 'one') {
    const left = end - audio.currentTime;
    if (cf > 0) {
      const fadeOut = left < cf ? clamp(left / cf, 0, 1) : 1;
      const fadeIn = clamp(audio.currentTime / Math.max(cf * 0.6, 0.5), 0, 1);
      p.fadeGain = Math.max(0.0001, Math.min(fadeOut, p.fadeGain < 1 ? fadeIn : 1));
      applyVolume();
      if (fadeTicker == null && (left < cf || p.fadeGain < 1)) startFadeTicker();
    }
    if (end < audio.duration - 0.6 && audio.currentTime >= end) {
      advance(1, true);
      return;
    }
  }
  // Troca de faixa ANTES do fim real (últimos ~0,6 s, que no MP3 são silêncio/enchimento):
  // a troca acontece com a aba ainda "tocando". Esperar o evento "ended" abre um instante de
  // silêncio em que o Android pode congelar a aba com a tela apagada — e a próxima não começa.
  const dur = audio.duration;
  if (p.want && Number.isFinite(dur) && dur > 5 && audio.currentTime >= dur - 0.6 && p.earlyFor !== t.id) {
    p.earlyFor = t.id;
    logDiag('troca antecipada', `${t.titulo} → próxima`);
    advance(1, true);
    return;
  }
  timeThrottled();
  persistThrottled();
});

// Durante a transição, o timeupdate (≈4/s) é pouco; com a tela ligada refinamos o fade.
let fadeTicker = null;
function startFadeTicker() {
  fadeTicker = setInterval(() => {
    if (!player.playing || p.fadeGain >= 1 && effectiveEnd() - audio.currentTime > (state.settings.crossfade || 0)) {
      clearInterval(fadeTicker); fadeTicker = null; return;
    }
    audio.dispatchEvent(new Event('timeupdate'));
  }, 100);
}

audio.addEventListener('durationchange', () => { updatePosition(); emit('player:time'); });
audio.addEventListener('ratechange', updatePosition);
audio.addEventListener('seeked', updatePosition);
audio.addEventListener('progress', () => emit('player:buffer'));

/* --- Media Session (tela de bloqueio, fones Bluetooth, relógio, carro) ---- */
function updateMediaSession(t) {
  if (!ms || !t) return;
  const seed = t.artwork_seed;
  const artwork = t.cover_art
    ? [{ src: t.cover_art, sizes: '640x640', type: 'image/jpeg' }]
    : [96, 192, 256, 512].map((s) => ({ src: artworkUrl(seed, s), sizes: `${s}x${s}`, type: 'image/png' }));
  try {
    ms.metadata = new MediaMetadata({ title: t.titulo, artist: t.artista, album: p.context?.label || t.categoria || 'Louvor Player', artwork });
  } catch { /* navegador antigo */ }
}

function updatePosition() {
  if (!ms?.setPositionState) return;
  const d = audio.duration;
  if (!Number.isFinite(d) || d <= 0) return;
  try {
    ms.setPositionState({ duration: d, playbackRate: audio.playbackRate || 1, position: clamp(audio.currentTime, 0, d) });
  } catch { /* posição inválida durante a troca */ }
}

if (ms) {
  const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* ação não suportada */ } };
  set('play', () => player.play());
  set('pause', () => player.pause('tela de bloqueio / fone / relógio'));
  set('stop', () => player.pause('tela de bloqueio (parar)'));
  set('previoustrack', () => player.prev());
  set('nexttrack', () => player.next());
  set('seekto', (d) => {
    if (d.fastSeek && 'fastSeek' in audio) audio.fastSeek(d.seekTime);
    else player.seek(d.seekTime);
  });
  // Não registrar ±10 s: quando existem, o Android (notificação, Android Auto, espelhamento
  // no carro por Bluetooth/Wi-Fi) e o iPhone mostram só "voltar/avançar 10 s" no lugar de
  // "anterior/próxima". Sem eles, o carro exibe os botões de faixa; a barra usa 'seekto'.
  set('seekbackward', null);
  set('seekforward', null);
}

/* --- Pré-carregamento da próxima faixa (Service Worker) ------------------- */
function schedulePrefetch() {
  if (!state.settings.autoPrefetch || !navigator.serviceWorker?.controller) return;
  if (navigator.connection?.saveData) return;
  const ids = [];
  const n = p.queue.length;
  for (let k = 1; k <= 2 && k < n; k++) {
    const id = p.queue[(p.index + k) % n];
    if (p.index + k >= n && p.repeat !== 'all') break;
    if (!state.cached.has(id)) ids.push(id);
  }
  if (ids.length) navigator.serviceWorker.controller.postMessage({ type: 'PREFETCH', urls: ids.map(streamUrl) });
  // Letras da atual e das próximas (para a letra abrir mesmo se a internet cair).
  const near = [p.queue[p.index], ...[1, 2].map((k) => p.queue[(p.index + k) % n])].filter((x) => x != null);
  import('../features/lyrics.js').then((m) => m.warmLyrics(near)).catch(() => {});
}

/* --- Persistência da fila ------------------------------------------------- */
function persist() {
  if (p.index < 0) return;
  local.set('player', {
    queue: p.queue.slice(0, 1500),
    original: p.original?.slice(0, 1500) || null,
    currentId: player.currentId,
    time: Math.floor(audio.currentTime || 0),
    shuffle: p.shuffle,
    repeat: p.repeat,
    context: p.context,
  });
}
addEventListener('pagehide', persist);
/* --- Uma música por vez em todo o aparelho -------------------------------------
 * App instalado + aba do Chrome, ou duas abas: cada cópia tem sua fila e poderia tocar
 * junto (ex.: o fone/tela de bloqueio retoma a outra). Quando uma começa a tocar, avisa
 * as demais, que pausam. Funciona sem internet (canal local do navegador).
 * ------------------------------------------------------------------------------ */
const INSTANCE = Math.random().toString(36).slice(2);
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('ibmp3-player') : null;
function announce(type, extra = {}) {
  const msg = { type, from: INSTANCE, t: Date.now(), ...extra };
  if (channel) channel.postMessage(msg);
  else try { localStorage.setItem('ibmp3.bus', JSON.stringify(msg)); } catch { /* sem armazenamento */ }
}
function onPeer(m) {
  if (!m || m.from === INSTANCE) return;
  if (m.type === 'playing' && (player.playing || p.want)) {
    logDiag('outra janela', 'outra janela/aba do app começou a tocar — pausando esta');
    player.pause('outra janela do app começou a tocar');
    toast('Esta janela pausou: o app começou a tocar em outra janela/aba.', 'info');
  } else if (m.type === 'hello') {
    announce('here', { playing: player.playing });
  } else if (m.type === 'here') {
    logDiag('outra janela', `há outra janela/aba do app aberta${m.playing ? ' (tocando)' : ''}`);
  }
}
if (channel) channel.onmessage = (e) => onPeer(e.data);
else addEventListener('storage', (e) => { if (e.key === 'ibmp3.bus' && e.newValue) try { onPeer(JSON.parse(e.newValue)); } catch { /* ignore */ } });
audio.addEventListener('playing', () => announce('playing'));
announce('hello');

// Ciclo de vida da aba (Chrome): mostra no diagnóstico se o sistema congelou ou descartou a página.
logDiag('app aberto', `player ${PLAYER_BUILD}${document.wasDiscarded ? ' — a aba tinha sido DESCARTADA pelo sistema' : ''}`);
document.addEventListener('freeze', () => logDiag('aba congelada pelo sistema', player.playing ? 'estava tocando' : (p.want ? 'entre faixas/aguardando' : 'parado')));
document.addEventListener('resume', () => logDiag('aba descongelada', player.playing ? 'tocando' : 'parado'));
addEventListener('online', () => logDiag('rede', 'conectado'));
addEventListener('offline', () => logDiag('rede', 'sem internet'));
document.addEventListener('visibilitychange', () => {
  if (player.playing || p.want) logDiag(document.visibilityState === 'hidden' ? 'tela apagada' : 'tela acesa', player.playing ? 'tocando' : 'parado');
  if (document.visibilityState === 'hidden') {
    persist();
    // Tela apagando: se a música está no aparelho mas toca pelo Service Worker, passa a ler direto do aparelho.
    const cur = player.current;
    if (cur && player.playing && !audio.src.startsWith('blob:') && blobs.has(cur.id)) {
      logDiag('recuperação', 'tela apagada: lendo direto do aparelho');
      reloadAt(audio.currentTime);
    }
  }
  else { updatePosition(); emit('player:time'); }
});

function emitState() { emit('player:state', { playing: player.playing, want: p.want, loading: p.loading, shuffle: p.shuffle, repeat: p.repeat }); }
function emitQueue() { emit('player:queue'); }

/* --- Ponte opcional com o equalizador (carregado sob demanda) ------------- */
export const fx = { resume: null, state: null };
