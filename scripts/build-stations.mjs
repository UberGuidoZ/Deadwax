#!/usr/bin/env node
// Builds the saved station files the radio reads: data/stations/<id>.json.
//
//   npm run stations                 build every station
//   npm run stations -- shellac      build just one (or several, space-separated)
//
// Each file lists a station's records and their track lengths, so the radio
// can work out what's on with one download, and every listener gets the same
// list. Each month a station plays 150 records picked from its 300 most-played,
// a different set every month. The picks come from the station and the month,
// so rebuilding within the same month gives the same list.
// Needs Node 20+ and a connection to archive.org.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as api from '../js/api.js';
import { STATIONS, SNAPSHOT_VERSION, BLOCK_MS, DEFAULT_TRACK, stationParts, hash } from '../js/schedule.js';

const POOL = 150;          // records each station plays in a month
const CANDIDATES = 300;    // ...picked from this many of its most-played
const AT_ONCE = 4;         // polite: requests to the Archive in flight at a time
const MIN_RECORDS = 10;    // fewer than this means something went wrong; keep the old file

const pause = ms => new Promise(r => setTimeout(r, ms));

async function withRetry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (i >= tries) throw e; await pause(1500 * i); }
  }
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); }
  }));
  return out;
}

// A record always starts at the top of an hour at the latest, so only its first
// hour of tracks can ever play. Keeping just those changes nothing on air, and
// stops 400-hour compilations from bloating the files.
export function playableHour(tracks) {
  const out = [];
  let t = 0;
  for (const tr of tracks) {
    if (t >= BLOCK_MS / 1000) break;
    out.push(tr);
    t += tr.length || DEFAULT_TRACK;
  }
  return out;
}

/** One record, trimmed to what the radio needs. */
export function slim(it) {
  return {
    id: it.id,
    title: it.title,
    creator: it.creator || undefined,
    year: it.year || undefined,
    tracks: playableHour(it.tracks).map(t => {
      const row = [t.file, Math.round(t.length * 10) / 10, t.title];
      if (t.creator && t.creator !== it.creator) row.push(t.creator);
      return row;
    }),
  };
}

/** "2026-12": each calendar month (UTC) gets its own picks. */
export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

/** A fixed shuffle: the same ids and seed always give the same order. */
export function shuffled(ids, seed) {
  return [...ids].sort((a, b) => hash(`${seed}|${a}`) - hash(`${seed}|${b}`) || (a < b ? -1 : a > b ? 1 : 0));
}

export async function buildStation(station, { log = () => {}, month = monthKey() } = {}) {
  const parts = stationParts(station);
  const per = Math.ceil(CANDIDATES / parts.length), want = Math.ceil(POOL / parts.length);
  const picked = [], seen = new Set();
  let failed = 0, candidates = 0;
  for (const q of parts) {   // a station with several parts takes an equal share from each
    const found = await withRetry(() => api.search(`(${q}) AND ${api.MUSIC}`, { rows: per, sort: 'downloads desc' }));
    const order = shuffled(found.docs.map(d => d.id).filter(id => !seen.has(id)), `${station.id}|${month}|${q}`);
    candidates += order.length;
    // Walk the shuffled list, skipping records with nothing to play, until this part's share is full.
    let got = 0;
    for (let i = 0; got < want && i < order.length;) {
      const batch = order.slice(i, i + (want - got) + 5);
      i += batch.length;
      const items = await mapLimit(batch, AT_ONCE, async id => {
        try { return await withRetry(() => api.item(id)); }
        catch { failed++; return null; }
      });
      for (const it of items) {
        if (got >= want || !it || !it.tracks.length || api.isSpam(it) || seen.has(it.id)) continue;
        seen.add(it.id); picked.push(it); got++;
      }
    }
  }
  const records = picked.map(slim)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));   // fixed order: the schedule depends on it
  log(`${station.id.padEnd(10)} ${String(records.length).padStart(3)} records from ${candidates} candidates, ${records.reduce((n, r) => n + r.tracks.length, 0)} tracks${failed ? ` (${failed} wouldn't load)` : ''}`);
  return { version: SNAPSHOT_VERSION, station: station.id, name: station.name, built: new Date().toISOString().slice(0, 10), month, records };
}

export async function buildAll({ outDir, only = [], log = console.log } = {}) {
  await mkdir(outDir, { recursive: true });
  const todo = only.length ? STATIONS.filter(s => only.includes(s.id)) : STATIONS;
  const unknown = only.filter(id => !STATIONS.some(s => s.id === id));
  if (unknown.length) throw new Error(`No station called: ${unknown.join(', ')}`);
  const problems = [];
  for (const station of todo) {
    try {
      const snap = await buildStation(station, { log });
      if (snap.records.length < MIN_RECORDS) {
        problems.push(`${station.id}: only ${snap.records.length} records, kept the previous file`);
        continue;
      }
      await writeFile(new URL(`${station.id}.json`, outDir), JSON.stringify(snap) + '\n');
    } catch (e) {
      const why = e instanceof TypeError ? 'couldn’t reach archive.org' : e.message;
      problems.push(`${station.id}: ${why}, kept the previous file`);
    }
  }
  // A small summary that's easy to read in a pull request or on GitHub.
  const summary = { version: SNAPSHOT_VERSION, built: new Date().toISOString(), stations: {} };
  for (const s of STATIONS) {
    try {
      const j = JSON.parse(await readFile(new URL(`${s.id}.json`, outDir), 'utf8'));
      summary.stations[s.id] = { built: j.built, month: j.month, records: j.records.length, tracks: j.records.reduce((n, r) => n + r.tracks.length, 0) };
    } catch { summary.stations[s.id] = null; }
  }
  await writeFile(new URL('index.json', outDir), JSON.stringify(summary, null, 2) + '\n');
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outDir = new URL('../data/stations/', import.meta.url);
  const started = Date.now();
  const problems = await buildAll({ outDir, only: process.argv.slice(2) });
  console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)}s. Files are in data/stations/.`);
  if (problems.length) {
    console.log('\nProblems:\n  ' + problems.join('\n  '));
    process.exitCode = 1;
  }
}
