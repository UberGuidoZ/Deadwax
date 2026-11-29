import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../js/api.js';
import { locate, guide, STATIONS, blockStart, blockOf, BLOCK_MS } from '../js/schedule.js';

// Fake Archive: 30 records, each with 3 tracks of 100s, 200s and 300s.
const ids = Array.from({ length: 30 }, (_, i) => `rec${String(i).padStart(2, '0')}`);
let calls = 0;
api.setFetcher(async url => {
  calls++;
  if (String(url).includes('/data/stations/')) return { ok: false, status: 404 };   // no saved files: live fallback
  const json = url.includes('advancedsearch')
    ? { response: { numFound: ids.length, docs: ids.map(identifier => ({ identifier, title: identifier })) } }
    : (() => {
        const id = decodeURIComponent(url.split('/metadata/')[1]);
        return { metadata: { title: `Title ${id}`, creator: 'Band' }, files: [
          { name: 'b.mp3', format: 'VBR MP3', track: '2', length: '03:20', title: 'Two' },
          { name: 'a.mp3', format: 'VBR MP3', track: '1', length: '100', title: 'One' },
          { name: 'c.mp3', format: 'VBR MP3', track: '3/3', length: '5:00' },
          { name: 'a.ogg', format: 'Ogg Vorbis', length: '100' },
          { name: 'a.flac', format: 'Flac' },
        ] };
      })();
  return { ok: true, json: async () => json };
});

test('parseLength handles mm:ss, h:mm:ss and seconds', () => {
  assert.equal(api.parseLength('06:36'), 396);
  assert.equal(api.parseLength('1:02:03'), 3723);
  assert.equal(api.parseLength('396.5'), 396.5);
  assert.equal(api.parseLength(undefined), 0);
});

test('pickTracks keeps one rendition, in track order', async () => {
  const it = await api.item('rec00');
  assert.deepEqual(it.tracks.map(t => t.file), ['a.mp3', 'b.mp3', 'c.mp3']);
  assert.deepEqual(it.tracks.map(t => t.length), [100, 200, 300]);
  assert.equal(it.duration, 600);
});

test('archive links and query escaping', () => {
  assert.equal(api.parseArchiveLink('https://archive.org/details/78rpm_hise?foo=1'), '78rpm_hise');
  assert.equal(api.parseArchiveLink('hello'), null);
  assert.equal(api.escapeQuery('ac/dc: "live" (1979)'), 'ac dc live 1979');
});

test('every listener lands on the same track at the same moment', async () => {
  const s = STATIONS[0];
  const t = blockStart(blockOf(Date.UTC(2026, 10, 27, 20, 0))) + 1234567;
  const a = await locate(s, t), b = await locate(s, t);
  assert.equal(a.item.id, b.item.id);
  assert.equal(a.index, b.index);
  assert.equal(a.offset, b.offset);
  assert.ok(a.offset >= 0 && a.start <= t && a.end > t);
});

test('schedule walks forward without gaps', async () => {
  const s = STATIONS[3];
  const start = blockStart(blockOf(Date.UTC(2026, 10, 27, 9)));
  let t = start, n = 0;
  while (t < start + BLOCK_MS && n < 40) {
    const seg = await locate(s, t);
    assert.equal(seg.start, t, 'each segment begins where the last ended');
    t = seg.end; n++;
  }
  assert.equal(t, start + BLOCK_MS, 'the block is filled exactly to the hour');
});

test('different stations play different things', async () => {
  const t = Date.UTC(2026, 10, 27, 21, 17);
  const picks = await Promise.all(STATIONS.slice(0, 6).map(s => locate(s, t)));
  assert.ok(new Set(picks.map(p => p.item.id)).size > 1);
});

test('guide starts with what is on now and ends with the next hour', async () => {
  const s = STATIONS[1], t = Date.UTC(2026, 10, 27, 22, 30);
  const rows = await guide(s, t);
  assert.ok(rows[0].start <= t && rows[0].end > t);
  assert.equal(rows.at(-1).start, blockStart(blockOf(t) + 1));
  assert.ok(calls > 0);
});

test('search drops spam and reports how many it dropped', async () => {
  api.setFetcher(async () => ({ ok: true, json: async () => ({ response: { numFound: 3, docs: [
    { identifier: 'tiger-rag-1918', title: 'Tiger Rag' },
    { identifier: 'avast-internet-security-crack-activation-code-latest', title: 'Avast Crack + Activation Code' },
    { identifier: 'nch-pixillion-keygen', title: 'Pixillion' },
  ] } }) }));
  const r = await api.search('unique-query-for-spam-test');
  assert.deepEqual(r.docs.map(d => d.id), ['tiger-rag-1918']);
  assert.equal(r.fetched, 3);
  assert.equal(r.dropped, 2);
  assert.equal(r.total, 3);
});

test('searches include Live Music Archive recordings (mediatype "etree")', () => {
  assert.match(api.MUSIC, /mediatype:audio/);
  assert.match(api.MUSIC, /mediatype:etree/);
});

test('license links get readable names', () => {
  assert.equal(api.licenseLabel('https://creativecommons.org/licenses/by-nc-sa/4.0/'), 'CC BY-NC-SA 4.0');
  assert.equal(api.licenseLabel('http://creativecommons.org/licenses/by/3.0/us/'), 'CC BY 3.0');
  assert.equal(api.licenseLabel('https://creativecommons.org/publicdomain/zero/1.0/'), 'CC0 (public domain dedication)');
  assert.equal(api.licenseLabel('http://creativecommons.org/publicdomain/mark/1.0/'), 'Public domain');
  assert.equal(api.licenseLabel('https://example.com/terms'), 'See license');
  assert.equal(api.licenseLabel(''), '');
});

test('show years come from Live Music Archive identifiers', () => {
  const y = id => api.showYear(id, '11-28', 2026);
  assert.equal(y('gd80-11-28.sbd.vernon.20049.sbeok.shnf'), 1980);
  assert.equal(y('311-1997-11-28.sbd.flac16'), 1997);
  assert.equal(y('dead2015-11-28'), 2015);
  assert.equal(y('band2026-11-28'), 0, 'not this year');
  assert.equal(y('someshow-11-28-remix'), 0, 'no year, not a date');
  assert.equal(y('phish1995-11-280'), 0, 'near miss');
});
