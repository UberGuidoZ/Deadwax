// Everything personal lives in this browser's localStorage. No accounts, no server.

const KEY = 'deadwax:v1';
const blank = () => ({ crate: [], history: [], volume: 0.9, view: 'grid', autoplay: true });

let state = load();
const listeners = new Set();

function load() {
  try { return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return blank(); }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: keep it in memory */ }
  listeners.forEach(f => f(state));
}

export const onChange = f => (listeners.add(f), () => listeners.delete(f));
export const get = k => state[k];
export function set(k, v) { state[k] = v; save(); }

const card = it => ({ id: it.id, title: it.title, creator: it.creator || '', year: it.year || '' });

export const inCrate = id => state.crate.some(c => c.id === id);
export function toggleCrate(it) {
  state.crate = inCrate(it.id) ? state.crate.filter(c => c.id !== it.id) : [card(it), ...state.crate];
  save();
  return inCrate(it.id);
}
export function moveInCrate(id, dir) {
  const i = state.crate.findIndex(c => c.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= state.crate.length) return;
  [state.crate[i], state.crate[j]] = [state.crate[j], state.crate[i]];
  save();
}

/** Remember where the listener stopped in a record, for "Keep listening". */
export function remember(it, index, time, length) {
  const done = length > 0 && index === it.tracks.length - 1 && time > length - 10;
  state.history = state.history.filter(h => h.id !== it.id);
  if (!done) state.history.unshift({ ...card(it), index, time: Math.floor(time), tracks: it.tracks.length, at: Date.now() });
  state.history = state.history.slice(0, 24);
  save();
}
export const resumeFor = id => state.history.find(h => h.id === id);
export function forget(id) { state.history = state.history.filter(h => h.id !== id); save(); }
