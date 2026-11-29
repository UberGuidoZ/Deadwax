// One audio element for the whole site. Two modes:
//  record — you pick a record, it plays its tracks in order and resumes later
//  radio  — the station decides; pausing drops you out, playing rejoins live

import { fileUrl, thumb } from './api.js';
import { locate, markBroken } from './schedule.js';
import * as store from './store.js';

const audio = new Audio();
audio.preload = 'auto';
audio.volume = store.get('volume');

export const events = new EventTarget();
const emit = (type, detail) => events.dispatchEvent(new CustomEvent(type, { detail }));

export const now = { mode: null, item: null, index: 0, station: null, seg: null, loading: false };
let pendingSeek = 0, lastSaved = 0, token = 0;

export const audioEl = audio;
export const isPlaying = () => !audio.paused && !audio.ended;

function load(it, index, time) {
  const tr = it.tracks[index];
  now.item = it; now.index = index;
  pendingSeek = time || 0;
  audio.src = fileUrl(it.id, tr.file);
  setMediaSession(it, tr);
  return start();
}

async function start() {
  try { await audio.play(); }
  catch (e) { if (e.name === 'NotAllowedError') emit('blocked'); else if (e.name !== 'AbortError') emit('error', e.message); }
  emit('change', now);
}

export function playItem(it, index = 0, time = 0) {
  if (!it.tracks.length) { emit('error', 'This record has no streamable audio.'); return; }
  token++;
  Object.assign(now, { mode: 'record', station: null, seg: null });
  return load(it, Math.min(index, it.tracks.length - 1), time);
}

export async function playRadio(station) {
  const mine = ++token;
  Object.assign(now, { mode: 'radio', station, loading: true });
  audio.pause();
  emit('change', now);
  try {
    const seg = await locate(station);
    if (mine !== token) return;
    now.seg = seg; now.loading = false;
    await load(seg.item, seg.index, seg.offset);
  } catch (e) {
    if (mine !== token) return;
    now.loading = false;
    emit('error', e.message);
    emit('change', now);
  }
}

export function toggle() {
  if (!now.item && !now.station) return;
  if (now.mode === 'radio') {
    if (isPlaying()) { audio.pause(); emit('change', now); }
    else playRadio(now.station);            // a radio never resumes; it rejoins live
    return;
  }
  if (audio.paused) start(); else { audio.pause(); saveProgress(true); emit('change', now); }
}

export function next() {
  if (now.mode === 'radio') return playRadio(now.station);
  if (now.item && now.index < now.item.tracks.length - 1) return load(now.item, now.index + 1, 0);
  saveProgress(true); emit('ended', now);
}
export function prev() {
  if (now.mode !== 'record') return;
  if (audio.currentTime > 4 || now.index === 0) { audio.currentTime = 0; return; }
  load(now.item, now.index - 1, 0);
}
export function seek(sec) {
  if (now.mode !== 'record' || !Number.isFinite(audio.duration)) return;
  audio.currentTime = Math.max(0, Math.min(audio.duration - 0.5, sec));
}
export function setVolume(v) { audio.volume = v; store.set('volume', v); }

function saveProgress(force) {
  if (now.mode !== 'record' || !now.item) return;
  const t = Date.now();
  if (!force && t - lastSaved < 5000) return;
  lastSaved = t;
  store.remember(now.item, now.index, audio.currentTime || 0, audio.duration || 0);
}

audio.addEventListener('loadedmetadata', () => {
  if (pendingSeek > 0 && Number.isFinite(audio.duration)) {
    audio.currentTime = Math.min(pendingSeek, Math.max(0, audio.duration - 1));
  }
  pendingSeek = 0;
});
// ---- Sleep timer ---------------------------------------------------------
// Either "stop when this track ends" or a fade-out at a set time.
let stopAfterTrack = false, sleepTimer = 0;
export const sleep = { until: 0, endOfTrack: false };
export function setSleep(minutes) {          // 0 = off, 'track' = end of this track
  clearTimeout(sleepTimer);
  stopAfterTrack = minutes === 'track';
  sleep.endOfTrack = stopAfterTrack;
  sleep.until = typeof minutes === 'number' && minutes > 0 ? Date.now() + minutes * 60000 : 0;
  if (sleep.until) sleepTimer = setTimeout(fadeToSleep, minutes * 60000);
  emit('sleep', sleep);
}
function fadeToSleep() {
  const start = audio.volume, steps = 20;
  let i = 0;
  const tick = setInterval(() => {
    audio.volume = Math.max(0, start * (1 - ++i / steps));
    if (i >= steps) { clearInterval(tick); goToSleep(); audio.volume = start; }
  }, 400);                                   // eight-second fade
}
function goToSleep() {
  stopAfterTrack = false; clearTimeout(sleepTimer);
  sleep.until = 0; sleep.endOfTrack = false;
  if (!audio.paused) { audio.pause(); saveProgress(true); }
  emit('sleep', sleep); emit('slept'); emit('change', now);
}

audio.addEventListener('timeupdate', () => {
  saveProgress(false);
  if (now.mode === 'radio' && now.seg && Date.now() >= now.seg.end) {
    if (stopAfterTrack) return goToSleep();
    playRadio(now.station);
  }
  emit('time', { t: audio.currentTime, d: audio.duration });
});
audio.addEventListener('ended', () => {
  if (stopAfterTrack) return goToSleep();
  if (now.mode === 'radio') playRadio(now.station); else next();
});
audio.addEventListener('error', () => {
  if (!audio.src) return;
  emit('error', 'That track wouldn’t load from the Archive, skipping ahead.');
  if (now.mode === 'radio') markBroken(now.item?.id);   // otherwise the station would retry the same record
  setTimeout(() => (now.mode === 'radio' ? playRadio(now.station) : next()), 1200);
});
['play', 'pause', 'waiting', 'playing'].forEach(e => audio.addEventListener(e, () => emit('change', now)));
window.addEventListener('pagehide', () => saveProgress(true));

function setMediaSession(it, tr) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: tr.title, artist: tr.creator || it.creator, album: now.station ? now.station.name : it.title,
    artwork: [{ src: thumb(it.id), sizes: '180x180' }],
  });
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', toggle);
  ms.setActionHandler('pause', toggle);
  ms.setActionHandler('nexttrack', next);
  ms.setActionHandler('previoustrack', now.mode === 'record' ? prev : null);
}
