// Stations built from several searches take an equal share from each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../js/api.js';
import { STATIONS, findRecords, stationParts } from '../js/schedule.js';

const asked = [];
api.setFetcher(async url => {
  const q = new URL(String(url)).searchParams.get('q');
  const rows = +new URL(String(url)).searchParams.get('rows');
  asked.push({ q, rows });
  const tag = q.includes('collection:78rpm') ? 'shellac' : q.includes('collection:etree') ? 'tape' : 'net';
  const docs = Array.from({ length: rows }, (_, i) => ({ identifier: `${tag}${i}`, title: `${tag} ${i}` }));
  if (q.includes('collection:netlabels')) docs.push({ identifier: 'shellac0', title: 'already listed' });   // duplicates are dropped
  return { ok: true, json: async () => ({ response: { numFound: 999, docs } }) };
});

test('Country Mile mixes three sources in equal shares', async () => {
  const s = STATIONS.find(x => x.id === 'country');
  assert.equal(stationParts(s).length, 3);
  const ids = await findRecords(s, 150);
  const count = p => ids.filter(id => id.startsWith(p)).length;
  assert.deepEqual([count('shellac'), count('tape'), count('net')], [50, 50, 50]);
  assert.equal(new Set(ids).size, ids.length, 'no duplicates');
  assert.ok(asked.every(a => a.rows === 50));
});

test('a one-search station still asks once for the full list', async () => {
  asked.length = 0;
  const ids = await findRecords(STATIONS.find(x => x.id === 'shellac'), 150);
  assert.equal(asked.length, 1);
  assert.equal(ids.length, 150);
});

test('new stations come last, so existing ones keep their frequencies', () => {
  assert.equal(STATIONS.find(x => x.id === 'shellac').freq, '87.9');
  assert.equal(STATIONS.find(x => x.id === '1950s').freq, '100.7');
  assert.equal(STATIONS.at(-1).id, 'country');
});
