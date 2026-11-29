#!/usr/bin/env node
// Builds the saved station files the radio reads: data/stations/<id>.json.
//
//   npm run stations                 build every station
//   npm run stations -- shellac      build just one (or several, space-separated)
//
// Each file lists a station's records and their track lengths, so the radio
// can work out what's on with one download, and every listener gets the same
// list. Run it again whenever you want fresh picks (monthly is plenty).
// Needs Node 20+ and a connection to archive.org.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as api from '../js/api.js';
import { STATIONS, SNAPSHOT_VERSION, BLOCK_MS, DEFAULT_TRACK } from '../js/schedule.js';

const POOL = 150;          // most-played records to keep per station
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

export async function buildStation(station, { log = () => {} } = {}) {
  const found = await withRetry(() => api.search(`(${station.q}) AND mediatype:audio`, { rows: POOL, sort: 'downloads desc' }));
  const ids = found.docs.map(d => d.id);
  let failed = 0;
  const items = await mapLimit(ids, AT_ONCE, async id => {
    try { return await withRetry(() => api.item(id)); }
    catch { failed++; return null; }
  });
  const records = items
    .filter(it => it && it.tracks.length && !api.isSpam(it))
    .map(slim)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));   // fixed order: the schedule depends on it
  log(`${station.id.padEnd(10)} ${String(records.length).padStart(3)} records, ${records.reduce((n, r) => n + r.tracks.length, 0)} tracks${failed ? ` (${failed} wouldn't load)` : ''}`);
  return { version: SNAPSHOT_VERSION, station: station.id, name: station.name, built: new Date().toISOString().slice(0, 10), records };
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
      summary.stations[s.id] = { built: j.built, records: j.records.length, tracks: j.records.reduce((n, r) => n + r.tracks.length, 0) };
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
