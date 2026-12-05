// Radio: every station plays a fixed schedule, so every listener hears the
// same record at the same moment. Each hour is a "block"; inside a block the
// station walks a deterministic sequence of records drawn from its pool.

import { search, item, request, MUSIC } from './api.js';

export const BLOCK_MS = 60 * 60 * 1000;
export const EPOCH = Date.UTC(2026, 0, 1);
export const DEFAULT_TRACK = 240;   // seconds, when the Archive doesn't list a length
const POOL_SIZE = 250;
const MAX_WALK = 120;
const PREFETCH = 24;          // live fallback: records to request at once

// Shown on a station's page, under its description.
const NOTE_78 = 'Drawn from 78s of the era, so the odd spoken-word record (a language lesson, a speech, a recitation) can come up between songs.';
const NOTE_COUNTRY = 'Mixes three sources: country 78s from 1940 to 1959, live tapes from the Live Music Archive, and netlabel releases. A live set can fill most of an hour, and the odd spoken-word 78 can turn up.';
export const NOTE_COMMUNITY = 'Community uploads marked with a Creative Commons license. Each license is set by whoever uploaded it, and the files are hosted by the Internet Archive; nobody reviews them first, so this may include anything.';

const curated = [
  { id: 'shellac', name: 'Shellac Hour', blurb: 'Sides from the Great 78 Project, crackle and all.', q: 'collection:georgeblood', note: NOTE_78 },
  { id: 'jazz-age', name: 'Jazz Age', blurb: 'Fox trots, hot bands and dance orchestras on 78.', q: 'collection:78rpm AND subject:jazz', note: NOTE_78 },
  { id: 'delta', name: 'Delta Hours', blurb: 'Blues on shellac, from the parlor to the juke joint.', q: 'collection:78rpm AND subject:blues', note: NOTE_78 },
  { id: 'hillbilly', name: 'Barn Dance', blurb: 'Old-time, string bands and early country.', q: 'collection:78rpm AND (subject:country OR subject:"old time")', note: NOTE_78 },
  { id: 'parlor', name: 'Parlor Classics', blurb: 'Opera, art song and orchestras pressed before LPs.', q: 'collection:georgeblood AND (subject:classical OR subject:opera)', note: NOTE_78 },
  { id: 'tapers', name: 'Taper’s Section', blurb: 'Audience and soundboard tapes from the Live Music Archive.', q: 'collection:etree' },
  { id: 'dead-air', name: 'Dead Air', blurb: 'Grateful Dead shows, one long jam at a time.', q: 'collection:GratefulDead' },
  { id: 'netlabel', name: 'Netlabel Night', blurb: 'Free releases from the netlabel scene.', q: 'collection:netlabels' },
  { id: 'drift', name: 'Drift', blurb: 'Ambient and drone from the netlabels.', q: 'collection:netlabels AND subject:ambient' },
  { id: 'circuit', name: 'Circuit', blurb: 'Electronic, IDM and chip music.', q: 'collection:netlabels AND (subject:electronic OR subject:idm OR subject:chiptune)' },
  { id: 'open-mic', name: 'Open Mic', blurb: 'Creative Commons uploads from the Archive’s community.', note: NOTE_COMMUNITY,
    q: 'collection:opensource_audio AND mediatype:audio AND subject:music AND licenseurl:*creativecommons*' },
];

const decades = [1900, 1910, 1920, 1930, 1940, 1950].map(d => ({
  id: `${d}s`, name: `The ${d}s on 78`, generated: true,
  blurb: `Records pressed between ${d} and ${d + 9}.`, note: NOTE_78,
  q: `collection:78rpm AND year:[${d} TO ${d + 9}]`,
}));

// Added after the decade stations so every existing station keeps its frequency.
// A station with "parts" takes an equal share of records from each search.
const later = [
  { id: 'country', name: 'Country Mile', blurb: 'Postwar country 78s, live bluegrass and Americana, and netlabel country, mixed together.', note: NOTE_COUNTRY,
    parts: [
      'collection:78rpm AND subject:country AND year:[1940 TO 1959]',
      'collection:etree AND subject:(country OR bluegrass OR americana OR "alt-country")',
      'collection:netlabels AND subject:(country OR bluegrass OR americana)',
    ] },
];

export const STATIONS = [...curated, ...decades, ...later].map((s, i) => ({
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

// ---- Where a station's records come from -------------------------------
// Preferred: a saved station file (data/stations/<id>.json) built by
// scripts/build-stations.mjs. It lists every record with its track lengths,
// so tuning in takes one download and every listener has the same list.
// Fallback, when there is no file yet or it fails to load: ask the Archive
// live, one record at a time (slower, and the list can drift).

export const SNAPSHOT_VERSION = 1;
const snapshotUrl = id => new URL(`../data/stations/${encodeURIComponent(id)}.json`, import.meta.url).href;

/** Turn a saved record into the same shape api.item() returns. */
export function recordFromSnapshot(r) {
  const tracks = (r.tracks || []).map(([file, length, title, creator], i) => ({
    id: r.id, file, length: +length || 0,
    title: title || file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
    creator: creator || r.creator || '', album: r.title || r.id, track: i + 1,
  }));
  return {
    id: r.id, title: r.title || r.id, creator: r.creator || '', year: r.year || '', date: r.year || '',
    description: '', collection: [], subject: [], venue: '', label: '', mediatype: 'audio',
    tracks, duration: tracks.reduce((t, x) => t + x.length, 0),
  };
}

const sources = new Map();
async function loadSnapshot(station) {
  try {
    const res = await request(snapshotUrl(station.id));
    if (!res.ok) return null;
    const j = await res.json();
    if (j?.version !== SNAPSHOT_VERSION || !Array.isArray(j.records) || !j.records.length) return null;
    const byId = new Map(j.records.map(r => [r.id, recordFromSnapshot(r)]));
    return { saved: true, built: j.built, ids: [...byId.keys()], get: async id => byId.get(id) || null };
  } catch { return null; }
}
/** A station's most-played records: one search, or an equal share from each of its parts. */
export const stationParts = station => station.parts || [station.q];
export async function findRecords(station, total) {
  const parts = stationParts(station), each = Math.ceil(total / parts.length);
  const found = await Promise.all(parts.map(q => search(`(${q}) AND ${MUSIC}`, { rows: each, sort: 'downloads desc' })));
  return [...new Set(found.flatMap(r => r.docs.map(d => d.id)))];
}

function liveSource(station) {
  const get = async id => { try { return await item(id); } catch { return null; } };
  if (station.ids) return { saved: false, ids: station.ids, get };
  return findRecords(station, POOL_SIZE)
    .then(ids => ({ saved: false, ids: ids.sort(), get }));   // sorted so ranking jitter rarely reorders it
}
/** The station's record list and a way to get each record, cached per page load. */
export function source(station) {
  if (!sources.has(station.id)) {
    const job = (station.ids ? Promise.resolve(null) : loadSnapshot(station))
      .then(snap => snap || liveSource(station));
    sources.set(station.id, job);
    job.catch(() => sources.delete(station.id));
  }
  return sources.get(station.id);
}
export async function pool(station) { return (await source(station)).ids; }

// A record that won't stream (removed from the Archive, say) is skipped for
// the rest of this visit, so the station moves on instead of retrying it.
const broken = new Set();
export function markBroken(id) { if (id) broken.add(id); }

async function playable(src, id) {
  if (broken.has(id)) return null;
  const it = await src.get(id);
  return it && it.tracks.length ? it : null;
}

export const blockOf = ms => Math.floor((ms - EPOCH) / BLOCK_MS);
export const blockStart = b => EPOCH + b * BLOCK_MS;

/**
 * Walk a block from its start. Calls visit(segment) for each track;
 * stop by returning true. Segments carry absolute start/end times.
 */
async function walk(station, block, visit) {
  const src = await source(station), ids = src.ids;
  if (!ids.length) throw new Error(`${station.name} is off the air: nothing matched.`);
  const start = blockStart(block), end = start + BLOCK_MS;
  // Without a saved file each record is a lookup; start the hour's likely ones together.
  if (!src.saved) for (let k = 0; k < PREFETCH; k++) src.get(ids[hash(`${station.id}|${block}|${k}`) % ids.length]);
  let t = start;
  for (let k = 0; k < MAX_WALK && t < end; k++) {
    const id = ids[hash(`${station.id}|${block}|${k}`) % ids.length];
    const it = await playable(src, id);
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
