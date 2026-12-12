/**
 * Orar Juntos: salas sincronizadas. O anfitrião controla a música e o tempo;
 * os participantes acompanham (posição corrigida pela latência e pelo relógio do servidor).
 */
import { state, emit, listen, upsertTrack, track } from '../lib/store.js';
import { api } from '../lib/api.js';
import { local } from '../lib/util.js';
import { player } from '../player/player.js';
import { timer } from './prayer-timer.js';
import { toast, toastError } from '../ui/feedback.js';

export const room = {
  code: null,
  isHost: false,
  data: null,
  blocked: false, // o navegador bloqueou o play automático: precisa de um toque
};

let pollTimer = null, pushTimer = null, unsub = [];

export async function createRoom() {
  try {
    const ctx = player.context;
    const data = await api('prayer_room_create', {
      body: {
        playlist_id: ctx?.type === 'playlist' && /^\d+$/.test(String(ctx.id)) ? Number(ctx.id) : null,
        current_song_id: player.currentId,
        timer_remaining_seconds: timer.active ? Math.round(timer.remaining) : null,
      },
    });
    start(data.code, true);
    await push();
    toast(`Sala ${data.code} criada. Convide pelo link!`, 'success');
    return data.code;
  } catch (e) { toastError(e); return null; }
}

export async function joinRoom(code) {
  code = String(code || '').trim().toUpperCase();
  if (!code) return false;
  if (!/^ORAR-/.test(code)) code = `ORAR-${code}`;
  try {
    const data = await api('prayer_room_sync', { query: { code } });
    start(code, data.is_host);
    apply(data);
    if (!data.is_host) toast('Você entrou na sala. A música acompanha o anfitrião.', 'success');
    return true;
  } catch (e) { toastError(e); return false; }
}

export async function leaveRoom() {
  const code = room.code;
  stop();
  if (code) api('prayer_room_leave', { body: { code } }).catch(() => {});
  toast(room.isHost ? 'Sala encerrada.' : 'Você saiu da sala.');
}

export function resumeRoom() {
  const saved = local.get('room');
  if (saved?.code) joinRoom(saved.code).then((ok) => { if (!ok) local.del('room'); });
}

export function inviteLink(code = room.code) {
  const u = new URL(location.href);
  u.hash = '';
  u.search = `?room=${encodeURIComponent(code)}`;
  return u.href;
}

function start(code, isHost) {
  stop(true);
  room.code = code;
  room.isHost = !!isHost;
  local.set('room', { code });
  if (isHost) {
    const schedule = () => { clearTimeout(pushTimer); pushTimer = setTimeout(push, 250); };
    unsub = [listen('player:track', schedule), listen('player:state', schedule), listen('player:seek', schedule), listen('timer', () => {})];
    pollTimer = setInterval(push, 5000);
  } else {
    pollTimer = setInterval(sync, 3000);
  }
  emit('room');
}

function stop(keepStorage = false) {
  clearInterval(pollTimer);
  clearTimeout(pushTimer);
  unsub.forEach((u) => u());
  unsub = [];
  room.code = null;
  room.isHost = false;
  room.data = null;
  room.blocked = false;
  if (!keepStorage) local.del('room');
  emit('room');
}

async function push() {
  if (!room.code || !room.isHost) return;
  try {
    const data = await api('prayer_room_sync', {
      query: { code: room.code },
      body: {
        current_song_id: player.currentId,
        position_seconds: Math.round(player.time * 10) / 10,
        is_playing: player.playing || player.wantsPlay,
        timer_remaining_seconds: timer.active ? Math.round(timer.remaining) : null,
      },
    });
    room.data = data;
    emit('room');
  } catch (e) {
    if (e.status === 404) { toast('A sala foi encerrada.', 'warning'); stop(); }
  }
}

async function sync() {
  if (!room.code || room.isHost) return;
  const sent = performance.now();
  try {
    const data = await api('prayer_room_sync', { query: { code: room.code } });
    data._latency = (performance.now() - sent) / 2000;
    apply(data);
  } catch (e) {
    if (e.status === 404) { toast('O anfitrião encerrou a sala.', 'warning'); stop(); }
  }
}

function apply(data) {
  room.data = data;
  if (room.isHost) { emit('room'); return; }
  const t = data.current_track;
  if (t) {
    if (!track(t.id)) upsertTrack(t);
    const target = (data.position_seconds || 0) + (data.is_playing ? data._latency || 0 : 0);
    if (player.currentId !== Number(t.id)) {
      player.loadTrack(t.id, { autoplay: data.is_playing, startAt: target, context: { type: 'room', id: data.code, label: `Sala ${data.code}` } });
    } else {
      if (Math.abs(player.time - target) > 2.5) player.seek(target);
      if (data.is_playing && !player.playing && !player.loading) {
        const pr = player.audio.play();
        pr?.then(() => { room.blocked = false; }).catch(() => { room.blocked = true; emit('room'); });
      } else if (!data.is_playing && player.playing) player.pause('sala de oração (anfitrião pausou)');
    }
  }
  emit('room');
}

/** Toque do usuário para liberar o áudio (política de autoplay dos navegadores). */
export function unlockAudio() {
  room.blocked = false;
  player.play();
  sync();
}

export const inRoom = () => !!room.code;
export { state };
