// Radio: every station plays a fixed schedule, so every listener hears the
// same record at the same moment. Each hour is a "block"; inside a block the
// station walks a deterministic sequence of records drawn from its pool.

import { search, item } from './api.js';

export const BLOCK_MS = 60 * 60 * 1000;
export const EPOCH = Date.UTC(2026, 0, 1);
const DEFAULT_TRACK = 240;   // seconds, when the Archive doesn't list a length
const POOL_SIZE = 250;
const MAX_WALK = 120;

const curated = [
  { id: 'shellac', name: 'Shellac Hour', blurb: 'Sides from the Great 78 Project, crackle and all.', q: 'collection:georgeblood' },
  { id: 'jazz-age', name: 'Jazz Age', blurb: 'Fox trots, hot bands and dance orchestras on 78.', q: 'collection:78rpm AND subject:jazz' },
  { id: 'delta', name: 'Delta Hours', blurb: 'Blues on shellac, from the parlor to the juke joint.', q: 'collection:78rpm AND subject:blues' },
  { id: 'hillbilly', name: 'Barn Dance', blurb: 'Old-time, string bands and early country.', q: 'collection:78rpm AND (subject:country OR subject:"old time")' },
  { id: 'parlor', name: 'Parlor Classics', blurb: 'Opera, art song and orchestras pressed before LPs.', q: 'collection:georgeblood AND (subject:classical OR subject:opera)' },
  { id: 'tapers', name: 'Taper’s Section', blurb: 'Audience and soundboard tapes from the Live Music Archive.', q: 'collection:etree' },
  { id: 'dead-air', name: 'Dead Air', blurb: 'Grateful Dead shows, one long jam at a time.', q: 'collection:GratefulDead' },
  { id: 'netlabel', name: 'Netlabel Night', blurb: 'Free releases from the netlabel scene.', q: 'collection:netlabels' },
  { id: 'drift', name: 'Drift', blurb: 'Ambient and drone from the netlabels.', q: 'collection:netlabels AND subject:ambient' },
  { id: 'circuit', name: 'Circuit', blurb: 'Electronic, IDM and chip music.', q: 'collection:netlabels AND (subject:electronic OR subject:idm OR subject:chiptune)' },
  { id: 'open-mic', name: 'Open Mic', blurb: 'Whatever people uploaded this decade.', q: 'collection:opensource_audio AND mediatype:audio AND subject:music' },
];

const decades = [1900, 1910, 1920, 1930, 1940, 1950].map(d => ({
  id: `${d}s`, name: `The ${d}s on 78`, generated: true,
  blurb: `Records pressed between ${d} and ${d + 9}.`,
  q: `collection:78rpm AND year:[${d} TO ${d + 9}]`,
}));

export const STATIONS = [...curated, ...decades].map((s, i) => ({
  ...s, freq: (87.9 + i * 0.8).toFixed(1),
}));

export const stationById = id => STATIONS.find(s => s.id === id);

/** Personal station from a crate: q is a list of identifiers. */
export function crateStation(ids, name = 'Your crate') {
  return { id: `crate:${ids.join(',')}`, name, blurb: 'Records you saved, on a loop everyone shares.', ids, freq: '—' };
}

export function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return h >>> 0;
}

const pools = new Map();
export async function pool(station) {
  if (station.ids) return station.ids;
  if (!pools.has(station.id)) {
    const job = search(`(${station.q}) AND mediatype:audio`, { rows: POOL_SIZE, sort: 'downloads desc' })
      .then(r => r.docs.map(d => d.id).sort());   // sorted so ranking jitter rarely reorders the pool
    pools.set(station.id, job);
    job.catch(() => pools.delete(station.id));
  }
  return pools.get(station.id);
}

async function playable(id) {
  try {
    const it = await item(id);
    return it.tracks.length ? it : null;
  } catch { return null; }
}

export const blockOf = ms => Math.floor((ms - EPOCH) / BLOCK_MS);
export const blockStart = b => EPOCH + b * BLOCK_MS;

/**
 * Walk a block from its start. Calls visit(segment) for each track;
 * stop by returning true. Segments carry absolute start/end times.
 */
async function walk(station, block, visit) {
  const ids = await pool(station);
  if (!ids.length) throw new Error(`${station.name} is off the air: nothing matched.`);
  const start = blockStart(block), end = start + BLOCK_MS;
  let t = start;
  for (let k = 0; k < MAX_WALK && t < end; k++) {
    const id = ids[hash(`${station.id}|${block}|${k}`) % ids.length];
    const it = await playable(id);
    if (!it) continue;
    for (let i = 0; i < it.tracks.length && t < end; i++) {
      const len = (it.tracks[i].length || DEFAULT_TRACK) * 1000;
      const seg = { item: it, index: i, track: it.tracks[i], start: t, end: Math.min(t + len, end), k };
      if (await visit(seg)) return seg;
      t += len;
    }
  }
  return null;
}

/** What is on right now, and how far into it. */
export async function locate(station, now = Date.now()) {
  const seg = await walk(station, blockOf(now), s => s.end > now);
  if (!seg) throw new Error(`${station.name} has gone quiet — try another station.`);
  return { ...seg, offset: (now - seg.start) / 1000 };
}

/** A short guide: the rest of this record, the next few, and what opens the next hour. */
export async function guide(station, now = Date.now(), count = 5) {
  const rows = [];
  const add = s => {
    const last = rows[rows.length - 1];
    if (last && last.item.id === s.item.id && last.k === s.k && last.end === s.start) { last.end = s.end; return; }
    rows.push({ item: s.item, k: s.k, start: s.start, end: s.end });
  };
  await walk(station, blockOf(now), s => {
    if (s.end <= now) return false;
    add(s);
    return rows.length > count;
  });
  const nextBlock = blockOf(now) + 1;
  await walk(station, nextBlock, s => { add(s); return true; });
  if (rows.length > count + 1) rows.splice(count, rows.length - count - 1);
  return rows;
}
