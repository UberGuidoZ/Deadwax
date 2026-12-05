// Each month a station plays 150 records picked from its 300 most-played.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../js/api.js';
import { STATIONS } from '../js/schedule.js';
import { buildStation, monthKey } from '../scripts/build-stations.mjs';

api.setFetcher(async url => {
  url = String(url);
  const json = b => ({ ok: true, json: async () => b });
  if (url.includes('advancedsearch')) {
    const p = new URL(url).searchParams, q = p.get('q'), rows = +p.get('rows');
    const tag = q.includes('collection:78rpm') ? 's' : q.includes('collection:etree') ? 't' : q.includes('collection:netlabels') ? 'n' : 'r';
    return json({ response: { numFound: 5000, docs: Array.from({ length: rows }, (_, i) => ({ identifier: `${tag}${String(i).padStart(3, '0')}`, title: `${tag} ${i}` })) } });
  }
  const id = decodeURIComponent(url.split('/metadata/')[1]);
  const silent = id.endsWith('7');   // one in ten has nothing playable
  return json({ metadata: { title: id, creator: 'X' }, files: silent ? [{ name: 'a.txt', format: 'Text' }] : [{ name: 'a.mp3', format: 'VBR MP3', length: '03:00' }] });
});

const shellac = STATIONS.find(s => s.id === 'shellac');
const ids = snap => snap.records.map(r => r.id);

test('150 records, picked from the top 300, none without audio', async () => {
  const snap = await buildStation(shellac, { month: '2026-12' });
  assert.equal(snap.records.length, 150);
  assert.equal(snap.month, '2026-12');
  assert.ok(ids(snap).every(id => +id.slice(1) < 300), 'all from the top 300');
  assert.ok(ids(snap).some(id => +id.slice(1) >= 150), 'not just the top 150');
  assert.ok(!ids(snap).some(id => id.endsWith('7')), 'silent records skipped, others take their place');
});

test('same month, same picks; next month, a different set', async () => {
  const dec = ids(await buildStation(shellac, { month: '2026-12' }));
  const again = ids(await buildStation(shellac, { month: '2026-12' }));
  const jan = ids(await buildStation(shellac, { month: '2027-01' }));
  assert.deepEqual(again, dec);
  const overlap = jan.filter(id => dec.includes(id)).length;
  assert.ok(overlap < 110 && overlap > 40, `about half carry over by chance (got ${overlap})`);
});

test('Country Mile still takes an equal share from each source', async () => {
  const snap = await buildStation(STATIONS.find(s => s.id === 'country'), { month: '2026-12' });
  const count = t => ids(snap).filter(id => id[0] === t).length;
  assert.deepEqual([count('s'), count('t'), count('n')], [50, 50, 50]);
  assert.ok(ids(snap).every(id => +id.slice(1) < 100), "each from its source's top 100");
});

test('the month comes from the calendar', () => {
  assert.equal(monthKey(new Date(Date.UTC(2027, 0, 1, 6, 17))), '2027-01');
});
