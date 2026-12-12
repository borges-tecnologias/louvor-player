// Estado central da aplicação + barramento de eventos.
import { local } from './util.js';

const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const listen = (type, fn) => {
  const h = (e) => fn(e.detail);
  bus.addEventListener(type, h);
  return () => bus.removeEventListener(type, h);
};

const DEFAULT_SETTINGS = {
  normalize: true,      // equaliza o volume entre faixas (LUFS medido no servidor)
  skipSilence: true,    // pula silêncios de início/fim detectados no servidor
  crossfade: 0,         // segundos (desativado no iPhone)
  eqEnabled: false,     // equalizador (Web Audio) — opcional
  eqGains: [0, 0, 0, 0, 0],
  eqPreset: 'flat',
  prayerFade: 15,       // segundos de fade-out ao fim do tempo de oração
  prayerGoal: 60,       // meta diária em minutos
  worshipSize: 34,
  autoPrefetch: true,   // baixa a próxima faixa antes (tocar com tela desligada)
  autoOffline: false,   // salva no aparelho cada música que tocar (botão no player)
};

export const state = {
  user: null,
  isRealAdmin: false,
  tracks: new Map(),
  order: [],              // ids na ordem alfabética do servidor
  playlists: [],
  categories: [],
  playlistTracks: new Map(), // cache: playlistId → [ids]
  cached: new Set(),      // ids disponíveis offline
  online: navigator.onLine,
  settings: { ...DEFAULT_SETTINGS, ...local.get('settings', {}) },
  recents: local.get('recents', []),
};

export function setSettings(patch) {
  Object.assign(state.settings, patch);
  local.set('settings', state.settings);
  emit('settings', patch);
}

export function setTracks(list) {
  const map = new Map();
  for (const t of list) map.set(Number(t.id), { ...t, id: Number(t.id) });
  state.tracks = map;
  state.order = list.map((t) => Number(t.id));
  local.set('cache.tracks', list);
  emit('library');
}

export function upsertTrack(t) {
  if (!t) return;
  const id = Number(t.id);
  const prev = state.tracks.get(id);
  state.tracks.set(id, { ...prev, ...t, id, _nt: undefined, _na: undefined, _nx: undefined, _pal: undefined });
  if (!prev) state.order.push(id);
  local.set('cache.tracks', [...state.tracks.values()].map(strip));
  emit('library');
  emit('track', id);
}

export function removeTrack(id) {
  state.tracks.delete(id);
  state.order = state.order.filter((x) => x !== id);
  local.set('cache.tracks', [...state.tracks.values()].map(strip));
  emit('library');
}

const strip = ({ _nt, _na, _nx, _pal, ...t }) => t;

export const track = (id) => state.tracks.get(Number(id));
export const allTracks = () => state.order.map((id) => state.tracks.get(id)).filter(Boolean);

export function setPlaylists(list) {
  state.playlists = list;
  local.set('cache.playlists', list);
  emit('playlists');
}

export function setCategories(list) {
  state.categories = list;
  local.set('cache.categories', list);
  emit('categories');
}

export function pushRecent(id) {
  state.recents = [id, ...state.recents.filter((x) => x !== id)].slice(0, 40);
  local.set('recents', state.recents);
  emit('recents');
}

export function loadCachedLibrary() {
  const tracks = local.get('cache.tracks');
  if (Array.isArray(tracks) && tracks.length) {
    for (const t of tracks) state.tracks.set(Number(t.id), { ...t, id: Number(t.id) });
    state.order = tracks.map((t) => Number(t.id));
  }
  state.playlists = local.get('cache.playlists', []);
  state.categories = local.get('cache.categories', []);
  return state.order.length > 0;
}
