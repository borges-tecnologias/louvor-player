/**
 * Tempo de Oração: um temporizador que conta enquanto a música toca e, ao final,
 * abaixa o volume suavemente e pausa. O tempo é medido pelo relógio (Date.now),
 * então continua correto mesmo com a tela desligada e o JavaScript desacelerado.
 */
import { state, emit, listen } from '../lib/store.js';
import { api } from '../lib/api.js';
import { local, isIOS, fmtTime } from '../lib/util.js';
import { player } from '../player/player.js';
import { toast } from '../ui/feedback.js';

const T = { total: 0, remaining: null, logged: 0, start: null, lastTs: null, lastSynced: null };

export const timer = {
  get active() { return T.remaining != null && T.remaining > 0; },
  get remaining() { return T.remaining; },
  get total() { return T.total; },
  get label() { return timer.active ? fmtTime(T.remaining) : ''; },

  start(minutes) {
    logElapsed();
    if (!minutes || minutes <= 0) return timer.cancel();
    T.total = minutes * 60;
    T.remaining = T.total;
    T.logged = 0;
    T.start = new Date();
    T.lastTs = player.playing ? Date.now() : null;
    player.setExtraGain(1);
    save();
    emit('timer');
    toast(`Tempo de oração: ${minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`}. Conta enquanto a música toca.`, 'success');
    if (!player.playing) player.play();
    askNotification();
  },

  addMinutes(m) {
    if (!timer.active) return timer.start(m);
    T.total += m * 60;
    T.remaining += m * 60;
    player.setExtraGain(1);
    save();
    emit('timer');
    toast(`+${m} min no tempo de oração.`, 'success');
  },

  cancel(silent = false) {
    logElapsed();
    T.total = 0; T.remaining = null; T.logged = 0; T.start = null; T.lastTs = null;
    player.setExtraGain(1);
    save();
    emit('timer');
    if (!silent) toast('Tempo de oração desativado.');
  },

  /** Restaura o estado salvo (servidor ou aparelho) sem iniciar a reprodução. */
  restore(server) {
    const unsynced = local.get('prayer.unsynced');
    const src = unsynced || server;
    const rem = Number(src?.remaining_seconds);
    if (rem > 0) {
      T.total = rem; T.remaining = rem; T.logged = 0; T.start = new Date();
      emit('timer');
    }
    if (unsynced) save();
  },
};

function tick() {
  if (!timer.active) return;
  const now = Date.now();
  if (player.playing) {
    if (T.lastTs != null) {
      const dt = (now - T.lastTs) / 1000;
      if (dt > 0 && dt < 6 * 3600) T.remaining = Math.max(0, T.remaining - dt);
    }
    T.lastTs = now;
  } else {
    T.lastTs = null;
  }
  // Fade-out suave nos últimos segundos (no iPhone o volume é controlado só pelo sistema).
  const fade = Number(state.settings.prayerFade) || 0;
  if (fade > 0 && !isIOS) player.setExtraGain(T.remaining < fade ? Math.max(0.02, T.remaining / fade) : 1);
  if (T.remaining <= 0) finish();
  emit('timer');
}

function finish() {
  player.pause('fim do tempo de oração');
  setTimeout(() => player.setExtraGain(1), 400);
  const minutes = Math.round(T.total / 60);
  logElapsed(true);
  T.total = 0; T.remaining = null; T.logged = 0; T.start = null; T.lastTs = null;
  save();
  emit('timer');
  toast('Seu tempo de oração terminou. Deus abençoe! 🙏', 'success', { duration: 8000 });
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ }
  if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState === 'hidden') {
    navigator.serviceWorker?.ready.then((reg) => reg.showNotification('Tempo de oração concluído', {
      body: `${minutes} min em oração. Deus abençoe!`, icon: 'assets/img/icon-192.png', badge: 'assets/img/icon-192.png', tag: 'prayer', silent: false,
    })).catch(() => {});
  }
  emit('prayer:logged');
}

function logElapsed(final = false) {
  if (T.total <= 0) return;
  const elapsed = Math.floor((T.total - (T.remaining ?? 0)) / 60 + (final ? 0.5 : 0));
  const delta = elapsed - T.logged;
  if (delta >= 1) {
    T.logged += delta;
    const date = today();
    api('prayer_log', { body: { minutes: delta, date } }).then(() => emit('prayer:logged')).catch((e) => {
      if (e?.status === 422) return; // recusado pelo servidor: não adianta tentar de novo
      const pend = pendingByDay();
      pend[date] = (pend[date] || 0) + delta; // guarda POR DIA: ao voltar a internet, conta no dia certo
      local.set('prayer.pendingLog', pend);
    });
  }
}

async function save() {
  const active = timer.active;
  const payload = {
    hours: active ? Math.max(1, Math.ceil(T.total / 3600)) : 0,
    remaining_seconds: active ? Math.round(T.remaining) : null,
  };
  T.lastSynced = payload.remaining_seconds;
  try {
    await api('save_prayer_timer', { body: payload });
    local.del('prayer.unsynced');
  } catch {
    local.set('prayer.unsynced', payload);
  }
}

/** Data local (AAAA-MM-DD) do aparelho. */
const today = () => new Date().toLocaleDateString('sv-SE');
/** Pendências de oração sem internet, por dia. Formato antigo (só um número) conta como hoje. */
function pendingByDay() {
  const v = local.get('prayer.pendingLog', null);
  if (typeof v === 'number') return v > 0 ? { [today()]: v } : {};
  return v && typeof v === 'object' ? v : {};
}

async function flushPending() {
  const pend = pendingByDay();
  if (!Object.keys(pend).length || !navigator.onLine) return;
  let changed = false;
  for (const [date, minutes] of Object.entries(pend)) {
    try {
      await api('prayer_log', { body: { minutes, date } });
      delete pend[date];
      changed = true;
    } catch (e) {
      if (e?.status === 422) { delete pend[date]; changed = true; } // fora do período: descarta
      else break; // sem rede: tenta depois
    }
  }
  if (Object.keys(pend).length) local.set('prayer.pendingLog', pend); else local.del('prayer.pendingLog');
  if (changed) emit('prayer:logged');
}

function askNotification() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

setInterval(tick, 1000);
listen('player:time', tick);
listen('player:state', () => { if (!player.playing) { tick(); T.lastTs = null; } else if (T.lastTs == null) T.lastTs = Date.now(); });
setInterval(() => {
  if (timer.active && Math.round(T.remaining) !== T.lastSynced) { save(); logElapsed(); }
  flushPending();
}, 60000);
addEventListener('online', flushPending);
addEventListener('pagehide', () => { if (timer.active) local.set('prayer.unsynced', { hours: Math.ceil(T.total / 3600), remaining_seconds: Math.round(T.remaining) }); });
