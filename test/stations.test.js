// The saved station files: build them against a fake Archive, then check the
// radio uses them with no per-record lookups, and that everyone stays in sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as api from '../js/api.js';
import { STATIONS, locate, guide, source, markBroken, blockStart, blockOf, BLOCK_MS } from '../js/schedule.js';
import { buildAll, playableHour } from '../scripts/build-stations.mjs';

const dir = await mkdtemp(join(tmpdir(), 'deadwax-'));
const outDir = pathToFileURL(dir + '/');
const count = { search: 0, metadata: 0, saved: 0 };
let archiveUp = true;

api.setFetcher(async url => {
  url = String(url);
  const json = body => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/data/stations/')) {
    count.saved++;
    try { return json(JSON.parse(await readFile(join(dir, decodeURIComponent(url.split('/data/stations/')[1])), 'utf8'))); }
    catch { return { ok: false, status: 404 }; }
  }
  if (!archiveUp) throw new TypeError('fetch failed');
  if (url.includes('advancedsearch')) {
    count.search++;
    const docs = Array.from({ length: 40 }, (_, i) => ({ identifier: `rec${String(i).padStart(2, '0')}`, title: `Record ${i}` }));
    docs.push({ identifier: 'avast-crack-activation-code', title: 'Avast Crack' });   // spam never reaches a station
    docs.push({ identifier: 'empty-item', title: 'Nothing here' });                   // no audio: left out
    return json({ response: { numFound: docs.length, docs } });
  }
  count.metadata++;
  const id = decodeURIComponent(url.split('/metadata/')[1]);
  const files = id === 'empty-item' ? [{ name: 'a.txt', format: 'Text' }] : [
    { name: 'side-a.mp3', format: 'VBR MP3', track: '1', length: '03:10', title: 'Side A' },
    { name: 'side-b.mp3', format: 'VBR MP3', track: '2', length: '190.4', title: 'Side B', creator: 'Guest Singer' },
  ];
  return json({ metadata: { title: `Title ${id}`, creator: 'The Band', year: '1928' }, files });
});

test('builder writes one file per station plus a summary', async () => {
  const problems = await buildAll({ outDir, log: () => {} });
  assert.deepEqual(problems, []);
  const files = await readdir(dir);
  for (const s of STATIONS) assert.ok(files.includes(`${s.id}.json`), s.id);
  const snap = JSON.parse(await readFile(join(dir, 'shellac.json'), 'utf8'));
  assert.equal(snap.version, 1);
  assert.equal(snap.records.length, 40, 'spam and silent items are left out');
  assert.deepEqual(snap.records.map(r => r.id), [...snap.records.map(r => r.id)].sort(), 'records are in a fixed order');
  assert.deepEqual(snap.records[0].tracks, [['side-a.mp3', 190, 'Side A'], ['side-b.mp3', 190.4, 'Side B', 'Guest Singer']]);
  const summary = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
  assert.equal(summary.stations.shellac.records, 40);
});

test('tuning in uses the saved file: one download, no Archive lookups', async () => {
  archiveUp = false;   // prove nothing else is needed
  const before = { ...count };
  const s = STATIONS.find(x => x.id === 'jazz-age');
  const t = blockStart(blockOf(Date.UTC(2026, 10, 28, 22))) + 58 * 60 * 1000;   // late in the hour: the worst case before
  const seg = await locate(s, t);
  assert.ok(seg.start <= t && seg.end > t);
  assert.equal(count.saved - before.saved, 1);
  assert.equal(count.metadata - before.metadata, 0);
  assert.equal(count.search - before.search, 0);
  assert.equal((await source(s)).saved, true);
  assert.equal(seg.track.creator, seg.index === 1 ? 'Guest Singer' : 'The Band');
  const rows = await guide(s, t);
  assert.equal(rows.at(-1).start, blockStart(blockOf(t) + 1), 'guide still reaches the next hour');
  archiveUp = true;
});

test('the saved schedule fills each hour exactly, with no gaps', async () => {
  const s = STATIONS.find(x => x.id === '1920s');
  const start = blockStart(blockOf(Date.UTC(2026, 10, 28, 3)));
  let t = start;
  while (t < start + BLOCK_MS) { const seg = await locate(s, t); assert.equal(seg.start, t); t = seg.end; }
  assert.equal(t, start + BLOCK_MS);
});

test('a record that will not stream is skipped', async () => {
  const s = STATIONS.find(x => x.id === 'delta');
  const t = Date.UTC(2026, 10, 28, 21, 30);
  const first = await locate(s, t);
  markBroken(first.item.id);
  const after = await locate(s, t);
  assert.notEqual(after.item.id, first.item.id);
});

test('with no saved file, a station falls back to the live Archive', async () => {
  const s = { id: 'not-built', name: 'Test', q: 'collection:test' };
  const before = count.search;
  const seg = await locate(s, Date.UTC(2026, 10, 28, 12, 5));
  assert.equal((await source(s)).saved, false);
  assert.ok(seg.item.tracks.length);
  assert.equal(count.search - before, 1, 'it asked the Archive for the station list');
});

test('only the first hour of a record is saved, since nothing later can play', () => {
  const minute = n => Array.from({ length: n }, (_, i) => ({ file: `${i}.mp3`, length: 60 }));
  assert.equal(playableHour(minute(500)).length, 60, 'a 500-minute compilation keeps 60 one-minute tracks');
  assert.equal(playableHour(minute(12)).length, 12, 'a short record keeps everything');
  const unknown = Array.from({ length: 40 }, (_, i) => ({ file: `${i}.mp3`, length: 0 }));
  assert.equal(playableHour(unknown).length, 15, 'unknown lengths count as 4 minutes, same as the radio');
});
