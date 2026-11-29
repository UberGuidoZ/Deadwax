import * as api from './api.js';
import { STATIONS, stationById, crateStation, guide, hash, NOTE_COMMUNITY } from './schedule.js';
import * as player from './player.js';
import * as store from './store.js';

const $ = (s, el = document) => el.querySelector(s);
const main = $('#main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = html => new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent.trim();
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/* ---------- catalog definitions ---------- */

// Community audio is the Archive's open upload area: only uploads marked with a
// Creative Commons license are shown from it, everywhere on the site.
const COMMUNITY = '(collection:opensource_audio AND licenseurl:*creativecommons*)';
// For searches across the whole Archive (like "More like this"): skip Community uploads without one.
const NO_UNLICENSED = 'NOT (collection:opensource_audio AND NOT licenseurl:*creativecommons*)';

export const COLLECTIONS = {
  '': { name: 'All music', q: `(collection:78rpm OR collection:etree OR collection:netlabels OR collection:audio_music OR ${COMMUNITY})` },
  georgeblood: { name: 'Great 78 Project', q: 'collection:georgeblood' },
  '78rpm': { name: '78 RPMs & cylinders', q: 'collection:78rpm' },
  etree: { name: 'Live Music Archive', q: 'collection:etree' },
  GratefulDead: { name: 'Grateful Dead', q: 'collection:GratefulDead' },
  netlabels: { name: 'Netlabels', q: 'collection:netlabels' },
  audio_music: { name: 'Music, arts & culture', q: 'collection:audio_music' },
  opensource_audio: { name: 'Community audio', q: COMMUNITY, note: NOTE_COMMUNITY },
};
const GENRES = ['jazz', 'blues', 'country', 'folk', 'gospel', 'classical', 'opera', 'dance', 'rock', 'electronic', 'ambient', 'experimental', 'hip hop', 'latin', 'polka', 'hawaiian'];
const DECADES = [1890, 1900, 1910, 1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];
const SORTS = { 'downloads desc': 'Most played', 'date asc': 'Oldest first', 'date desc': 'Newest first', 'titleSorter asc': 'Title A–Z' };

// Tonight's record: each weekday digs in a different crate. The pick itself
// is chosen by the date, so everyone sees the same record on the same day.
const NIGHTLY = [
  { q: 'collection:georgeblood', note: 'Sunday is for shellac: one side from the Great 78 Project, transferred from the original disc with every pop intact.' },
  { q: 'collection:etree', note: 'Monday needs a crowd. A full show from the Live Music Archive, taped by someone who was there.' },
  { q: 'collection:78rpm AND subject:jazz', note: 'Tuesday swings. A jazz record from the years when a three-minute side was the whole song.' },
  { q: 'collection:netlabels', note: 'Wednesday goes off the map: a free release from the netlabel scene.' },
  { q: 'collection:78rpm AND subject:blues', note: 'Thursday gets the blues, straight off a 78.' },
  { q: 'collection:GratefulDead', note: 'Friday night means a Dead show. Settle in; this one runs long.' },
  { q: 'collection:78rpm AND (subject:country OR subject:"old time")', note: 'Saturday is a barn dance. Old-time and early country on shellac.' },
];

const SHELVES = [
  { title: 'Most played 78s', q: 'collection:georgeblood', href: '#/browse?c=georgeblood' },
  { title: 'Live tapes people keep coming back to', q: 'collection:etree', href: '#/browse?c=etree' },
  { title: 'Netlabel favourites', q: 'collection:netlabels', href: '#/browse?c=netlabels' },
];

/* ---------- small renderers ---------- */

const icons = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4v16l13-8z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M6 6h12v12H6z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 6 5 13l1.4 1.4L11 9.8V20h2V9.8l4.6 4.6L19 13z"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="m12 18 7-7-1.4-1.4-4.6 4.6V4h-2v10.2l-4.6-4.6L5 11z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7l-1.4-1.4L9.2 12 2.9 5.7l1.4-1.4 6.3 6.3 6.3-6.3z"/></svg>',
};

function recCard(d, extra = '') {
  return `<a class="rec" href="#/item/${encodeURIComponent(d.id)}">
    <div class="art"><img loading="lazy" src="${api.thumb(d.id)}" alt="">${extra}</div>
    <h3>${esc(d.title)}</h3>
    <span class="by">${esc([d.creator, d.year].filter(Boolean).join(' · ') || ' ')}</span>
  </a>`;
}
function recRow(d) {
  return `<a class="rec" href="#/item/${encodeURIComponent(d.id)}">
    <img loading="lazy" src="${api.thumb(d.id)}" alt="" width="56" height="56" style="border-radius:4px;aspect-ratio:1;object-fit:cover;background:var(--disc)">
    <div><h3>${esc(d.title)}</h3><span class="by">${esc(d.creator || '')}</span></div>
    <span class="yr">${esc(d.year || '')}</span>
  </a>`;
}
const skeletons = n => Array.from({ length: n }, () => '<div><div class="sk" style="aspect-ratio:1"></div><div class="sk" style="height:14px;margin-top:10px;width:80%"></div></div>').join('');

function disc(id, cls = '') {
  const grooves = Array.from({ length: 18 }, (_, i) => `<circle r="${22 + i * 1.45}" />`).join('');
  return `<div class="disc ${cls}" data-disc="${esc(id)}"><svg viewBox="-50 -50 100 100" role="img" aria-label="Record">
    <defs><clipPath id="lbl-${hash(id)}"><circle r="17"/></clipPath>
      <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".14"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <ellipse cx="2" cy="47" rx="40" ry="3" fill="#000" opacity=".18"/>
    <g class="spin">
      <circle r="48" fill="#141414"/>
      <g fill="none" stroke="#fff" stroke-opacity=".06" stroke-width=".35">${grooves}</g>
      <circle r="18.4" fill="var(--red)"/>
      <image href="${api.thumb(id)}" x="-17" y="-17" width="34" height="34" preserveAspectRatio="xMidYMid slice" clip-path="url(#lbl-${hash(id)})"/>
      <circle r="17" fill="none" stroke="#000" stroke-opacity=".25" stroke-width=".6"/>
      <path d="M0-14 A14 14 0 0 1 14 0" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width=".5"/>
    </g>
    <circle r="48" fill="url(#sheen)"/>
    <circle r="1.6" fill="var(--bg)"/>
  </svg></div>`;
}
function syncDiscs() {
  document.querySelectorAll('[data-disc]').forEach(d => d.classList.toggle('on', player.isPlaying() && player.now.item?.id === d.dataset.disc));
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 3200);
}
// Network failures show a friendly line and a Retry button. retry defaults to
// redrawing the whole page; sections that load on their own pass their own.
function fail(where, e, retry = route) {
  const offline = e instanceof TypeError || /fetch|network/i.test(e?.message || '');
  const msg = offline ? 'The Archive didn’t answer. It may be busy; try again in a moment.' : (e?.message || 'Something went wrong loading this.');
  where.innerHTML = `<div class="oops"><p class="muted">${esc(msg)}</p><button class="btn" type="button">Retry</button></div>`;
  where.querySelector('button').onclick = () => retry();
}

function m3u(tracks, name) {
  const body = ['#EXTM3U', `#PLAYLIST:${name}`, ...tracks.flatMap(t => [
    `#EXTINF:${Math.round(t.length) || -1},${(t.creator || '').replace(/[\r\n,]/g, ' ')} - ${t.title.replace(/[\r\n]/g, ' ')}`,
    api.fileUrl(t.id, t.file)])].join('\n');
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([body], { type: 'audio/x-mpegurl' })),
    download: `${name.replace(/[^\w\- ]+/g, '').trim() || 'deadwax'}.m3u`,
  });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function onThisDay(el) {
  const d = new Date(), mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  try {
    const r = await api.search(`collection:etree AND identifier:*-${mmdd}*`, { rows: 60 });
    const seen = new Set(), shows = [];
    for (const doc of r.docs) {
      const year = api.showYear(doc.id, mmdd);
      const key = doc.id.split('.')[0].toLowerCase();       // one source per show
      if (!year || seen.has(key)) continue;
      seen.add(key);
      shows.push({ ...doc, year: String(year) });
      if (shows.length >= 16) break;
    }
    el.innerHTML = shows.map(x => recCard(x)).join('') || '<p class="muted">No live tapes from this date. Try again tomorrow.</p>';
  } catch (e) { fail(el, e, () => { el.innerHTML = skeletons(6); onThisDay(el); }); }
}

async function shelfInto(el, q, rows = 14) {
  try {
    const r = await api.search(`(${q}) AND ${api.MUSIC}`, { rows });
    el.innerHTML = r.docs.map(d => recCard(d)).join('') || '<p class="muted">Nothing here yet.</p>';
  } catch (e) { fail(el, e, () => { el.innerHTML = skeletons(6); shelfInto(el, q, rows); }); }
}

/* ---------- views ---------- */

async function viewHome() {
  const history = store.get('history');
  main.innerHTML = `
  <section class="band"><div class="wrap">
    <div class="hero" id="tonight">
      <div><p class="kicker">Tonight’s record</p><div class="sk" style="height:110px;max-width:520px"></div></div>
      <div class="disc sk" style="border-radius:50%"></div>
    </div>
    ${history.length ? `<div class="shelf"><div class="shelf-head"><h2>Keep listening</h2></div>
      <div class="rail">${history.map(h => recCard(h, `<span class="prog" style="width:${Math.max(4, Math.round(((h.index + 0.5) / h.tracks) * 100))}%"></span>`)).join('')}</div></div>` : ''}
    <div class="shelf"><div class="shelf-head"><h2>On this day: ${new Date().toLocaleDateString([], { month: 'long', day: 'numeric' })}</h2><a href="#/browse?c=etree">Live Music Archive</a></div>
      <p class="muted small" style="margin:-6px 0 14px">Live shows recorded on this date in years past.</p>
      <div class="rail" id="onthisday">${skeletons(6)}</div></div>
    <div class="shelf"><div class="shelf-head"><h2>On the air</h2><a href="#/radio">All ${STATIONS.length} stations</a></div>
      <div class="stations">${STATIONS.slice(0, 6).map(stationTile).join('')}</div></div>
    ${SHELVES.map((s, i) => `<div class="shelf"><div class="shelf-head"><h2>${esc(s.title)}</h2><a href="${s.href}">Browse</a></div>
      <div class="rail" id="shelf-${i}">${skeletons(6)}</div></div>`).join('')}
  </div></section>`;
  SHELVES.forEach((s, i) => shelfInto($(`#shelf-${i}`), s.q));
  onThisDay($('#onthisday'));
  bindStations(main);

  const box = $('#tonight');
  try {
    const day = new Date(), pick = NIGHTLY[day.getDay()];
    const r = await api.search(`(${pick.q}) AND ${api.MUSIC}`, { rows: 120 });
    const ids = r.docs.map(d => d.id).sort();
    if (!ids.length) throw new Error('No pick tonight. The Archive came back empty.');
    const it = await api.item(ids[hash(day.toDateString()) % ids.length]);
    box.innerHTML = `<div>
        <p class="kicker">Tonight’s record · ${day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <h1>${esc(it.title)}</h1>
        <p class="facts"><span>${esc(it.creator || 'Unknown artist')}</span>${it.year ? `<span>${esc(it.year)}</span>` : ''}<span>${it.tracks.length} track${it.tracks.length === 1 ? '' : 's'} · ${api.fmtTime(it.duration)}</span></p>
        <p class="note">${esc(pick.note)}</p>
        <div class="row">
          <button class="btn solid" id="t-play">${icons.play} Play it</button>
          <a class="btn" href="#/item/${encodeURIComponent(it.id)}">Open the record</a>
          ${crateBtn(it)}
        </div></div>
      ${disc(it.id)}`;
    $('#t-play').onclick = () => player.playItem(it);
    bindCrate(box, it);
    syncDiscs();
  } catch (e) { fail(box, e); }
}

// The big Tune in button on a station page follows the player: Tune in → Tuning… → Stop.
function tuneState() {
  const b = $('#tune'), n = player.now;
  if (!b || n.mode !== 'radio' || n.station?.id !== b.dataset.station) return 'off';
  return n.loading ? 'tuning' : player.isPlaying() ? 'on' : 'off';
}
function syncTune() {
  const b = $('#tune');
  if (!b) return;
  const st = tuneState();
  b.innerHTML = st === 'on' ? `${icons.stop} Stop` : st === 'tuning' ? 'Tuning…' : `${icons.play} Tune in`;
  b.disabled = st === 'tuning';
  b.setAttribute('aria-pressed', st === 'on');
}

function stationTile(s) {
  const cur = player.now.mode === 'radio' && player.now.station?.id === s.id;
  return `<button class="st" data-station="${esc(s.id)}" aria-current="${cur}">
    <span class="fq">${esc(s.freq)}</span><span><b>${esc(s.name)}</b><span class="b">${esc(s.blurb)}</span></span></button>`;
}
function bindStations(root) {
  root.querySelectorAll('[data-station]').forEach(b => b.onclick = () => {
    const s = stationById(b.dataset.station);
    player.playRadio(s);
    location.hash = `#/radio/${s.id}`;
  });
}

async function viewRadio(id) {
  const ids = (id || '').startsWith('crate:') ? id.slice(6).split(',').filter(Boolean) : null;
  const s = ids ? crateStation(ids) : stationById(id)
    || (player.now.mode === 'radio' ? player.now.station : stationById(store.get('lastStation')) || STATIONS[0]);
  const idx = STATIONS.indexOf(s);
  main.innerHTML = `<section class="band"><div class="wrap">
    <h1>Radio</h1>
    <p class="muted">Every station plays a fixed schedule, so anyone tuned in hears the same record at the same moment. Turn the dial.</p>
    <div class="dial" role="group" aria-label="Stations"><div class="dial-track">
      <div class="dial-ticks"></div>
      ${STATIONS.map((st, i) => `<button style="left:${4 + (i / (STATIONS.length - 1)) * 92}%" data-dial="${esc(st.id)}" aria-current="${st === s}" title="${esc(st.name)}">${esc(st.freq)}</button>`).join('')}
      <div class="needle" style="left:${idx >= 0 ? 4 + (idx / (STATIONS.length - 1)) * 92 : 50}%"></div>
    </div></div>
    <div class="onair">
      <div id="np"><div class="sk" style="height:300px"></div></div>
      <div><h2>Coming up</h2><ol class="guide" id="guide"><li class="sk" style="height:180px"></li></ol></div>
    </div>
    <div class="shelf"><div class="shelf-head"><h2>All stations</h2></div><div class="stations">${STATIONS.map(stationTile).join('')}</div></div>
  </div></section>`;
  bindStations(main);
  main.querySelectorAll('[data-dial]').forEach(b => b.onclick = () => {
    const st = stationById(b.dataset.dial);
    player.playRadio(st);
    location.hash = `#/radio/${st.id}`;
  });
  const dialBtn = main.querySelector('[data-dial][aria-current=true]');
  dialBtn?.scrollIntoView({ block: 'nearest', inline: 'center' });

  renderOnAir(s);
}

// The "now playing" half of a station page. It redraws itself when the
// current record's time is up, and when the player moves on (see the
// player's change handler), so the page never goes stale.
let onAirTimer = 0;
async function renderOnAir(s) {
  clearTimeout(onAirTimer);
  const np = $('#np'), gl = $('#guide');
  if (!np) return;
  try {
    const rows = await guide(s);
    if ($('#np') !== np) return;   // the visitor moved to another page meanwhile
    const live = rows[0];
    np.dataset.station = s.id;
    np.dataset.item = live.item.id;
    np.innerHTML = `
      <p class="kicker"><span class="live-dot"></span>${esc(s.freq)} · ${esc(s.name)}</p>
      <h2 style="font-size:clamp(28px,3.6vw,44px)">${esc(live.item.title)}</h2>
      <p class="muted">${esc([live.item.creator, live.item.year].filter(Boolean).join(' · '))}</p>
      ${disc(live.item.id)}
      <div class="row" style="margin-top:18px">
        <button class="btn solid" id="tune" data-station="${esc(s.id)}"></button>
        <a class="btn" href="#/item/${encodeURIComponent(live.item.id)}">Open the record</a>
        <button class="btn" id="m3u">Playlist (.m3u)</button>
      </div>
      <p class="small muted" style="margin-top:14px">${esc(s.blurb)}</p>
      ${s.note ? `<p class="note-box small">${esc(s.note)}</p>` : ''}`;
    $('#tune').onclick = () => (tuneState() === 'on' ? player.toggle() : player.playRadio(s));
    syncTune();
    $('#m3u').onclick = () => m3u(rows.flatMap(r => r.item.tracks), `${s.name} ${clock(Date.now())}`);
    gl.innerHTML = rows.map((r, i) => `<li class="${i === 0 ? 'live' : ''}">
      <time datetime="${new Date(r.start).toISOString()}">${i === 0 ? 'Now' : clock(r.start)}</time>
      <div><a href="#/item/${encodeURIComponent(r.item.id)}">${esc(r.item.title)}</a><div class="small muted">${esc(r.item.creator || '')}${i === rows.length - 1 && i > 0 ? ' · opens the next hour' : ''}</div></div>
    </li>`).join('');
    syncDiscs();
    onAirTimer = setTimeout(() => renderOnAir(s), Math.max(1000, live.end - Date.now() + 500));
  } catch (e) { fail(np, e, () => renderOnAir(s)); gl.innerHTML = ''; }
}

function readParams() {
  const q = location.hash.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}
function writeParams(p) {
  const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => v));
  location.hash = `#/browse${Object.keys(clean).length ? '?' + new URLSearchParams(clean) : ''}`;
}

async function viewBrowse() {
  const p = readParams();
  const view = store.get('view');
  const sort = SORTS[p.sort] ? p.sort : 'downloads desc';
  main.innerHTML = `<section class="band"><div class="wrap">
    <h1>${p.q ? `“${esc(p.q)}”` : esc(COLLECTIONS[p.c || '']?.name || 'All music')}</h1>
    <div class="filters">
      <label class="sr" for="f-c">Collection</label>
      <select id="f-c">${Object.entries(COLLECTIONS).map(([k, v]) => `<option value="${k}" ${k === (p.c || '') ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
      <label class="sr" for="f-d">Decade</label>
      <select id="f-d"><option value="">Any decade</option>${DECADES.map(d => `<option value="${d}" ${String(d) === p.d ? 'selected' : ''}>${d}s</option>`).join('')}</select>
      <label class="sr" for="f-s">Sort</label>
      <select id="f-s">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${v}</option>`).join('')}</select>
      ${p.q ? `<button class="pill" id="f-clear" aria-pressed="true">“${esc(p.q)}” ✕</button>` : ''}
      <div class="seg" role="group" aria-label="Layout">
        <button data-view="grid" aria-pressed="${view === 'grid'}">Grid</button><button data-view="list" aria-pressed="${view === 'list'}">List</button>
      </div>
    </div>
    <div class="pills" role="group" aria-label="Genre">${GENRES.map(g => `<button class="pill" data-g="${g}" aria-pressed="${g === p.g}">${g}</button>`).join('')}</div>
    ${COLLECTIONS[p.c || '']?.note ? `<p class="note-box small" style="margin:0 0 16px">${esc(COLLECTIONS[p.c].note)}</p>` : ''}
    <p class="total" id="total">&nbsp;</p>
    <div id="results" class="${view === 'list' ? 'list' : 'grid'}">${skeletons(12)}</div>
    <div class="row" style="justify-content:center;margin-top:28px"><button class="btn" id="more" hidden>Load more</button></div>
  </div></section>`;

  const upd = patch => writeParams({ ...p, ...patch });
  $('#f-c').onchange = e => upd({ c: e.target.value });
  $('#f-d').onchange = e => upd({ d: e.target.value });
  $('#f-s').onchange = e => upd({ sort: e.target.value === 'downloads desc' ? '' : e.target.value });
  if (p.q) $('#f-clear').onclick = () => upd({ q: '' });
  main.querySelectorAll('[data-g]').forEach(b => b.onclick = () => upd({ g: p.g === b.dataset.g ? '' : b.dataset.g }));
  main.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { store.set('view', b.dataset.view); viewBrowse(); });

  const parts = [COLLECTIONS[p.c || '']?.q || COLLECTIONS[''].q, api.MUSIC];
  if (p.g) parts.push(`subject:"${api.escapeQuery(p.g)}"`);
  if (p.d && /^\d{4}$/.test(p.d)) parts.push(`year:[${p.d} TO ${+p.d + 9}]`);
  const words = api.escapeQuery(p.q || '');
  if (words) parts.push(`(${words})`);
  const q = parts.join(' AND ');

  const res = $('#results'), more = $('#more');
  let page = 1, fetched = 0, dropped = 0;
  const render = view === 'list' ? recRow : d => recCard(d);
  async function loadPage() {
    more.disabled = true;
    try {
      const r = await api.search(q, { rows: 48, page, sort });
      if (page === 1) res.innerHTML = '';
      res.insertAdjacentHTML('beforeend', r.docs.map(render).join(''));
      fetched += r.fetched; dropped += r.dropped;
      // Spam is only spotted as pages arrive, so the count corrects itself as you load more.
      const total = Math.max(0, r.total - dropped);
      $('#total').textContent = total ? `${total.toLocaleString()} record${total === 1 ? '' : 's'}` : '';
      if (!total && page === 1) res.innerHTML = `<div class="empty"><h2>Nothing on this shelf</h2><p>Try a different decade or genre, or clear the search.</p></div>`;
      more.hidden = fetched >= r.total || r.fetched === 0;
      page++;
    } catch (e) {
      if (page === 1) fail(res, e, loadPage);
      else toast('The Archive didn’t answer. Press Load more to try again.');
    }
    more.disabled = false;
  }
  more.onclick = loadPage;
  loadPage();
}

function crateBtn(it) {
  const on = store.inCrate(it.id);
  return `<button class="btn" data-crate aria-pressed="${on}">${on ? icons.check + ' In your crate' : icons.plus + ' Add to crate'}</button>`;
}
function bindCrate(root, it) {
  root.querySelectorAll('[data-crate]').forEach(b => b.onclick = () => {
    const on = store.toggleCrate(it);
    b.outerHTML = crateBtn(it);
    bindCrate(root, it);
    toast(on ? 'Added to your crate' : 'Taken out of your crate');
  });
}

async function viewItem(id) {
  main.innerHTML = `<section class="band"><div class="wrap"><div class="item"><div class="cover sk"></div><div><div class="sk" style="height:140px"></div></div></div></div></section>`;
  let it;
  try { it = await api.item(id); }
  catch (e) { return fail(main.querySelector('.wrap'), e); }
  if (api.isSpam(it) || !it.tracks.length) {
    const spam = api.isSpam(it);
    main.innerHTML = `<section class="band"><div class="wrap"><div class="empty">
      <h2>${spam ? 'That’s not a record' : 'Nothing to play here'}</h2>
      <p>${spam ? 'This upload is filed as audio on the Archive, but it’s a software ad, not music. Deadwax leaves those off the shelves.'
        : 'The Archive has no streamable audio for this item, so Deadwax can’t play it.'}</p>
      <div class="row" style="justify-content:center">
        <a class="btn" href="#/browse">Back to browsing</a>
        ${spam ? '' : `<a class="btn" href="${api.detailsUrl(id)}" rel="noopener">See it on archive.org</a>`}
      </div></div></div></section>`;
    return;
  }
  const resume = store.resumeFor(id);
  const coll = it.collection.find(c => COLLECTIONS[c]);
  const facts = [
    ['Artist', it.creator && `<a href="#/browse?q=${encodeURIComponent(it.creator)}">${esc(it.creator)}</a>`],
    ['Date', esc(it.date)], ['Venue', esc(it.venue)], ['Label', esc(it.label)],
    ['Collection', coll && `<a href="#/browse?c=${coll}">${esc(COLLECTIONS[coll].name)}</a>`],
    ['Length', it.duration ? `${api.fmtTime(it.duration)} · ${it.tracks.length} tracks` : `${it.tracks.length} tracks`],
    ['License', it.licenseUrl && /^https?:\/\//i.test(it.licenseUrl)
      ? `<a href="${esc(it.licenseUrl)}" rel="noopener">${esc(api.licenseLabel(it.licenseUrl))}</a>`
      : it.rights ? esc(it.rights.length > 120 ? it.rights.slice(0, 117) + '…' : it.rights)
      : `Not stated · <a href="${api.detailsUrl(id)}" rel="noopener">check archive.org</a>`],
  ].filter(([, v]) => v);
  const desc = plain(it.description);
  main.innerHTML = `<section class="band"><div class="wrap">
    <div class="item">
      <div><div class="cover"><img src="${api.thumb(id)}" alt=""></div></div>
      <div>
        <h1>${esc(it.title)}</h1>
        <dl class="meta">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
        <div class="row">
          ${it.tracks.length ? `<button class="btn solid" id="i-play">${icons.play} ${resume ? `Resume track ${resume.index + 1}` : 'Play'}</button>` : '<p class="muted">The Archive has no streamable audio for this item.</p>'}
          ${resume ? '<button class="btn" id="i-start">From the top</button>' : ''}
          ${crateBtn(it)}
          ${it.tracks.length ? '<button class="btn" id="i-m3u">Playlist (.m3u)</button>' : ''}
          <button class="btn" id="i-share">Share</button>
          <a class="btn" href="${api.detailsUrl(id)}" rel="noopener">On archive.org</a>
        </div>
        <ol class="tracks" id="tracks"></ol>
        ${desc ? `<h2 style="margin-top:32px;font-size:22px">Notes</h2><div class="desc ${desc.length > 600 ? 'clamp' : ''}" id="desc">${esc(desc)}</div>${desc.length > 600 ? '<button class="btn" id="desc-more" style="margin-top:8px">Read all</button>' : ''}` : ''}
        ${it.subject.length ? `<div class="tags">${it.subject.slice(0, 14).map(s => `<a href="#/browse?q=${encodeURIComponent(s)}">${esc(s)}</a>`).join('')}</div>` : ''}
      </div>
    </div>
    <div class="shelf"><div class="shelf-head"><h2>More like this</h2></div><div class="rail" id="similar">${skeletons(6)}</div></div>
  </div></section>`;
  renderTracks(it);
  bindCrate(main, it);
  if ($('#i-play')) $('#i-play').onclick = () => player.playItem(it, resume?.index || 0, resume?.time || 0);
  if ($('#i-start')) $('#i-start').onclick = () => player.playItem(it, 0, 0);
  if ($('#i-m3u')) $('#i-m3u').onclick = () => m3u(it.tracks, it.title);
  $('#i-share').onclick = () => shareLink(it.title, linkTo('item', id));
  if ($('#desc-more')) $('#desc-more').onclick = e => { $('#desc').classList.remove('clamp'); e.target.remove(); };

  const sim = $('#similar');
  try {
    const docs = await similarTo(it);
    sim.innerHTML = docs.map(d => recCard(d)).join('') || '<p class="muted">Nothing close enough on the shelves.</p>';
  } catch (e) { fail(sim, e, () => viewItem(id)); }
}

/** Records like this one: same artist first, then the same subject. */
async function similarTo(it) {
  const by = it.creator ? `creator:("${api.escapeQuery(it.creator)}")` : '';
  const about = it.subject?.[0] ? `subject:("${api.escapeQuery(it.subject[0])}")` : '';
  let docs = [];
  for (const q of [by, about].filter(Boolean)) {
    const r = await api.search(`${q} AND ${api.MUSIC} AND ${NO_UNLICENSED} AND NOT identifier:("${api.escapeQuery(it.id)}")`, { rows: 14 });
    docs = r.docs.filter(d => d.id !== it.id);
    if (docs.length >= 4) break;
  }
  return docs;
}

// ---- Keep playing when a record ends ----------------------------------
// Next unplayed record in your crate if this one is in it; otherwise
// something like it. Records already heard this visit are skipped.
const heardThisVisit = new Set();
async function nextRecordAfter(it) {
  const crate = store.get('crate').map(c => c.id);
  const at = crate.indexOf(it.id);
  if (at >= 0) {
    const next = crate.slice(at + 1).find(id => !heardThisVisit.has(id));
    if (next) return { id: next, why: 'next in your crate' };
  }
  const full = it.subject ? it : await api.item(it.id).catch(() => it);
  const pick = (await similarTo(full)).find(d => !heardThisVisit.has(d.id));
  return pick ? { id: pick.id, why: 'something like it' } : null;
}
async function keepPlaying(it) {
  if (!store.get('autoplay')) { toast('That’s the end of the record'); return; }
  try {
    for (let tries = 0; tries < 4; tries++) {
      const next = await nextRecordAfter(it);
      if (!next) break;
      heardThisVisit.add(next.id);
      const rec = await api.item(next.id).catch(() => null);
      if (!rec || !rec.tracks.length || api.isSpam(rec)) continue;
      if (player.now.mode !== 'record' || player.now.item?.id !== it.id) return;   // the listener chose something else meanwhile
      toast(`Up next, ${next.why}: ${rec.title}`);
      player.playItem(rec);
      return;
    }
    toast('That’s the end of the record. Nothing else close enough to play.');
  } catch { toast('That’s the end of the record'); }
}

// ---- Share ---------------------------------------------------------------
const linkTo = (kind, id) => `${location.origin}${location.pathname}#/${kind}/${encodeURIComponent(id)}`;
async function shareLink(title, url) {
  if (navigator.share) {
    try { await navigator.share({ title: `${title} on Deadwax`, url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }    // they closed the share sheet
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); }
  catch { toast(`Copy this link: ${url}`); }
}

// ---- Surprise me: a random record from the curated collections -----------
const SURPRISE_FROM = ['collection:georgeblood', 'collection:78rpm', 'collection:etree', 'collection:netlabels'];
const surpriseTotals = new Map();
async function surprise() {
  const btn = $('#surprise');
  if (btn.getAttribute('aria-busy') === 'true') return;
  btn.setAttribute('aria-busy', 'true');
  try {
    for (let tries = 0; tries < 5; tries++) {
      const q = `(${SURPRISE_FROM[Math.floor(Math.random() * SURPRISE_FROM.length)]}) AND ${api.MUSIC}`;
      if (!surpriseTotals.has(q)) surpriseTotals.set(q, (await api.search(q, { rows: 1, sort: '' })).total);
      const total = Math.min(surpriseTotals.get(q), 9999);   // the Archive won't page deeper than this
      if (!total) continue;
      const page = 1 + Math.floor(Math.random() * total);
      const doc = (await api.search(q, { rows: 1, page, sort: '' })).docs[0];
      if (!doc) continue;
      const rec = await api.item(doc.id).catch(() => null);
      if (!rec || !rec.tracks.length || api.isSpam(rec)) continue;
      location.hash = `#/item/${encodeURIComponent(rec.id)}`;
      player.playItem(rec);
      toast(`Surprise: ${rec.title}`);
      return;
    }
    toast('The Archive didn’t turn anything up. Try again.');
  } catch { toast('The Archive didn’t answer. Try again in a moment.'); }
  finally { btn.removeAttribute('aria-busy'); }
}
$('#surprise').onclick = surprise;

// ---- Player menu: share, sleep timer, keep playing ----------------------
const menu = $('#bar-menu'), moreBtn = $('#b-more');
const SLEEP_CHOICES = [['Off', 0], ['End of track', 'track'], ['15 min', 15], ['30 min', 30], ['60 min', 60]];
let sleepChoice = 0;
function drawMenu() {
  const n = player.now;
  const what = n.mode === 'radio' ? 'this station' : 'this record';
  const until = player.sleep.until ? ` · stops at ${clock(player.sleep.until)}` : player.sleep.endOfTrack ? ' · stops after this track' : '';
  menu.innerHTML = `
    <button role="menuitem" data-act="share">${navigator.share ? 'Share' : 'Copy a link to'} ${what}</button>
    <hr>
    <h4 id="sleep-h">Sleep timer${until}</h4>
    <div class="chips" role="group" aria-labelledby="sleep-h">${SLEEP_CHOICES.map(([label, v]) =>
      `<button role="menuitemradio" aria-checked="${String(v) === String(sleepChoice)}" data-sleep="${v}">${label}</button>`).join('')}</div>
    ${n.mode === 'record' ? `<hr><button role="menuitemcheckbox" aria-checked="${!!store.get('autoplay')}" data-act="auto">Keep playing when a record ends</button>` : ''}`;
}
// Open the menu just above the ⋯ button, kept on screen, with its pointer on the button.
function placeMenu() {
  const b = moreBtn.getBoundingClientRect(), w = menu.offsetWidth, gap = 12;
  const center = b.left + b.width / 2;
  const left = Math.min(Math.max(center - w / 2, gap), window.innerWidth - w - gap);
  menu.style.left = `${left}px`;
  menu.style.right = 'auto';
  menu.style.setProperty('--point', `${center - left}px`);
}
function openMenu() {
  drawMenu(); menu.hidden = false; placeMenu(); moreBtn.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus();
}
window.addEventListener('resize', () => { if (!menu.hidden) placeMenu(); });
function closeMenu(refocus) {
  if (menu.hidden) return;
  menu.hidden = true; moreBtn.setAttribute('aria-expanded', 'false');
  if (refocus) moreBtn.focus();
}
moreBtn.onclick = e => { e.stopPropagation(); menu.hidden ? openMenu() : closeMenu(); };
menu.addEventListener('click', e => {
  e.stopPropagation();
  const b = e.target.closest('button');
  if (!b) return;
  const n = player.now;
  if (b.dataset.act === 'share') {
    closeMenu();
    if (n.mode === 'radio') shareLink(n.station.name, linkTo('radio', n.station.id));
    else if (n.item) shareLink(n.item.title, linkTo('item', n.item.id));
  } else if (b.dataset.act === 'auto') {
    store.set('autoplay', !store.get('autoplay'));
    toast(store.get('autoplay') ? 'Keep playing is on' : 'Keep playing is off');
    drawMenu(); menu.querySelector('[data-act=auto]')?.focus();
  } else if (b.dataset.sleep != null) {
    const v = b.dataset.sleep;
    sleepChoice = v === 'track' ? 'track' : +v;
    player.setSleep(sleepChoice);
    toast(sleepChoice === 0 ? 'Sleep timer off' : sleepChoice === 'track' ? 'Stopping after this track' : `Stopping in ${sleepChoice} minutes`);
    drawMenu(); menu.querySelector(`[data-sleep="${v}"]`)?.focus();
  }
});
document.addEventListener('click', () => closeMenu());
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(true); });

let badgeTick = 0;
function syncBadge() {
  const badge = $('#b-badge'), s = player.sleep;
  clearInterval(badgeTick);
  const draw = () => {
    if (s.until) badge.textContent = Math.max(1, Math.ceil((s.until - Date.now()) / 60000));
    else badge.textContent = 'zz';
  };
  badge.hidden = !(s.until || s.endOfTrack);
  if (!badge.hidden) { draw(); if (s.until) badgeTick = setInterval(draw, 15000); }
  moreBtn.setAttribute('aria-label', `More: share, sleep timer, keep playing${s.until ? ` (sleep timer: ${Math.ceil((s.until - Date.now()) / 60000)} min left)` : s.endOfTrack ? ' (stopping after this track)' : ''}`);
}
player.events.addEventListener('sleep', syncBadge);
player.events.addEventListener('slept', () => { sleepChoice = 0; toast('Sleep timer: paused. Goodnight.'); });

function renderTracks(it) {
  const ol = $('#tracks');
  if (!ol) return;
  const cur = player.now.item?.id === it.id ? player.now.index : -1;
  ol.innerHTML = it.tracks.map((t, i) => `<li class="${i === cur ? 'cur' : ''}"><button data-t="${i}">
    <span class="n">${i === cur && player.isPlaying() ? '▶' : i + 1}</span><span>${esc(t.title)}</span><span class="len">${api.fmtTime(t.length)}</span></button></li>`).join('');
  ol.querySelectorAll('[data-t]').forEach(b => b.onclick = () => player.playItem(it, +b.dataset.t));
}

async function viewCrate(shared) {
  const mine = !shared;
  let items = mine ? store.get('crate') : shared.map(id => ({ id, title: id, creator: '' }));
  main.innerHTML = `<section class="band"><div class="wrap crate">
    <h1>${mine ? 'Your crate' : 'A crate someone shared'}</h1>
    <p class="muted">${mine ? 'Records you saved. Play them as a station, export a playlist, or send the link to a friend; it carries the whole crate.' : 'Tune in to play it as a station, or keep the records in your own crate.'}</p>
    <div class="row" style="margin:18px 0" id="crate-actions"></div>
    <ul id="crate-list"></ul>
    ${mine ? '<div class="share"><label class="sr" for="share">Share link</label><input id="share" readonly><button class="btn" id="copy">Copy link</button></div>' : ''}
  </div></section>`;

  const draw = () => {
    if (mine) items = store.get('crate');
    $('#crate-actions').innerHTML = items.length ? `
      <button class="btn solid" id="c-radio">${icons.play} Play as a station</button>
      <button class="btn" id="c-m3u">Playlist (.m3u)</button>
      ${mine ? '' : '<button class="btn" id="c-keep">Save all to my crate</button>'}` : '';
    $('#crate-list').innerHTML = items.length ? items.map((c, i) => `<li>
      <img src="${api.thumb(c.id)}" alt="" loading="lazy">
      <div><a href="#/item/${encodeURIComponent(c.id)}"><b>${esc(c.title)}</b></a><div class="small muted">${esc([c.creator, c.year].filter(Boolean).join(' · '))}</div></div>
      ${mine ? `<div class="row" style="gap:0">
        <button class="ic" data-mv="-1" data-id="${esc(c.id)}" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${icons.up}</button>
        <button class="ic" data-mv="1" data-id="${esc(c.id)}" aria-label="Move down" ${i === items.length - 1 ? 'disabled' : ''}>${icons.down}</button>
        <button class="ic" data-rm="${esc(c.id)}" aria-label="Remove">${icons.x}</button></div>` : ''}
    </li>`).join('') : `<li style="display:block"><div class="empty"><h2>The crate is empty</h2><p>Add records from any record page, then come back here.</p><a class="btn" href="#/browse">Start digging</a></div></li>`;
    if (mine) $('#share').value = items.length ? `${location.origin}${location.pathname}#/crate/${items.map(c => encodeURIComponent(c.id)).join(',')}` : '';
    const ids = items.map(c => c.id);
    if ($('#c-radio')) $('#c-radio').onclick = () => { const s = crateStation(ids); player.playRadio(s); location.hash = `#/radio/${s.id}`; };
    if ($('#c-m3u')) $('#c-m3u').onclick = async () => {
      toast('Building playlist…');
      const all = await Promise.all(ids.map(id => api.item(id).catch(() => null)));
      m3u(all.filter(Boolean).flatMap(x => x.tracks), mine ? 'Deadwax crate' : 'Shared crate');
    };
    if ($('#c-keep')) $('#c-keep').onclick = () => { items.forEach(c => { if (!store.inCrate(c.id)) store.toggleCrate(c); }); toast('Saved to your crate'); };
    main.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => { store.moveInCrate(b.dataset.id, +b.dataset.mv); draw(); });
    main.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { store.toggleCrate({ id: b.dataset.rm }); draw(); });
  };
  draw();
  if (mine) $('#copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('#share').value); toast('Link copied'); }
    catch { $('#share').select(); toast('Select the link and copy it'); }
  };
  if (!mine) {
    const loaded = await Promise.all(shared.map(id => api.item(id).catch(() => null)));
    items = loaded.filter(Boolean).map(x => ({ id: x.id, title: x.title, creator: x.creator, year: x.year }));
    draw();
  }
}

/* ---------- router ---------- */

async function route() {
  clearTimeout(onAirTimer);
  const [path] = location.hash.replace(/^#/, '').split('?');
  const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  document.querySelectorAll('[data-nav]').forEach(a => a.toggleAttribute('aria-current', false));
  const nav = document.querySelector(`[data-nav="${seg[0]}"]`);
  if (nav) nav.setAttribute('aria-current', 'page');
  window.scrollTo(0, 0);
  if (seg[0] === 'radio') return viewRadio(seg.slice(1).join('/'));
  if (seg[0] === 'browse') return viewBrowse();
  if (seg[0] === 'item' && seg[1]) return viewItem(seg[1]);
  if (seg[0] === 'crate') return viewCrate(seg[1] ? seg[1].split(',').filter(Boolean) : null);
  return viewHome();
}
window.addEventListener('hashchange', route);

/* ---------- search with type-ahead ---------- */

const form = $('#search'), input = $('#q'), sug = $('#suggest');
let sugTimer, sel = -1;
input.addEventListener('input', () => {
  clearTimeout(sugTimer);
  const v = input.value.trim();
  if (v.length < 2 || api.parseArchiveLink(v)) { sug.hidden = true; return; }
  sugTimer = setTimeout(async () => {
    try {
      const r = await api.search(`(${api.escapeQuery(v)}) AND ${api.MUSIC} AND ${COLLECTIONS[''].q}`, { rows: 6 });
      if (input.value.trim() !== v) return;
      sel = -1;
      sug.innerHTML = r.docs.map(d => `<li role="option"><a href="#/item/${encodeURIComponent(d.id)}"><img src="${api.thumb(d.id)}" alt=""><span><b>${esc(d.title)}</b><span class="small muted">${esc([d.creator, d.year].filter(Boolean).join(' · '))}</span></span></a></li>`).join('');
      sug.hidden = !r.docs.length;
    } catch { sug.hidden = true; }
  }, 250);
});
input.addEventListener('keydown', e => {
  const opts = [...sug.children];
  if (sug.hidden || !opts.length || !['ArrowDown', 'ArrowUp', 'Escape'].includes(e.key)) return;
  e.preventDefault();
  if (e.key === 'Escape') { sug.hidden = true; return; }
  sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
  opts.forEach((o, i) => o.setAttribute('aria-selected', i === sel));
});
sug.addEventListener('click', () => { sug.hidden = true; input.value = ''; });
document.addEventListener('click', e => { if (!form.contains(e.target)) sug.hidden = true; });
form.addEventListener('submit', e => {
  e.preventDefault();
  const v = input.value.trim();
  const chosen = sel >= 0 && !sug.hidden && sug.children[sel]?.querySelector('a');
  sug.hidden = true;
  if (chosen) { location.hash = chosen.getAttribute('href'); input.value = ''; return; }
  if (!v) return;
  const link = api.parseArchiveLink(v);
  location.hash = link ? `#/item/${encodeURIComponent(link)}` : `#/browse?q=${encodeURIComponent(v)}`;
  input.blur();
});

/* ---------- player bar ---------- */

const bar = $('#bar'), seekEl = $('#b-seek'), vol = $('#b-vol');
vol.value = store.get('volume');
vol.oninput = () => player.setVolume(+vol.value);
$('#b-play').onclick = player.toggle;
$('#b-next').onclick = player.next;
$('#b-prev').onclick = player.prev;
let seeking = false;
seekEl.addEventListener('input', () => { seeking = true; });
seekEl.addEventListener('change', () => {
  const d = player.audioEl.duration;
  if (Number.isFinite(d)) player.seek((seekEl.value / 1000) * d);
  seeking = false;
});

// Screen readers hear each new track once, not every time play/pause changes.
let announced = '';
function announce(n) {
  if (n.loading || !n.item) return;
  const t = n.item.tracks[n.index];
  const key = `${n.mode}|${n.item.id}|${n.index}`;
  if (key === announced) return;
  announced = key;
  const by = t.creator || n.item.creator;
  $('#sr-now').textContent = `Now playing${n.mode === 'radio' ? ` on ${n.station.name}` : ''}: ${t.title}${by ? `, by ${by}` : ''}`;
}

player.events.addEventListener('change', () => {
  const n = player.now;
  if (!n.item && !n.station) return;
  if (n.mode === 'record' && n.item) heardThisVisit.add(n.item.id);
  if (n.mode === 'radio' && n.station && !n.station.ids && store.get('lastStation') !== n.station.id) store.set('lastStation', n.station.id);
  announce(n);
  bar.hidden = false;
  bar.classList.toggle('playing', player.isPlaying());
  bar.classList.toggle('radio', n.mode === 'radio');
  $('#b-play').setAttribute('aria-label', player.isPlaying() ? (n.mode === 'radio' ? 'Stop' : 'Pause') : 'Play');
  if (n.loading) { $('#bar-title').textContent = `Tuning to ${n.station.name}…`; $('#bar-sub').textContent = ''; }
  else if (n.item) {
    const t = n.item.tracks[n.index];
    $('#bar-title').textContent = t.title;
    $('#bar-title').href = `#/item/${encodeURIComponent(n.item.id)}`;
    $('#bar-art').src = api.thumb(n.item.id);
    $('#bar-sub').textContent = n.mode === 'radio'
      ? `${n.station.freq} ${n.station.name} · ${t.creator || n.item.creator}`
      : `${t.creator || n.item.creator || n.item.title} · ${n.index + 1} of ${n.item.tracks.length}`;
  }
  syncDiscs();
  syncTune();
  const np = $('#np');
  if (n.mode === 'radio' && !n.loading && n.item && np?.dataset.station === n.station.id && np.dataset.item !== n.item.id) renderOnAir(n.station);
  if (n.item && location.hash.startsWith(`#/item/${encodeURIComponent(n.item.id)}`)) renderTracks(n.item);
  if (n.mode === 'radio') document.querySelectorAll('[data-station]').forEach(b => b.setAttribute('aria-current', b.dataset.station === n.station.id));
});
player.events.addEventListener('time', e => {
  const { t, d } = e.detail;
  $('#b-cur').textContent = api.fmtTime(t) === '–:––' ? '0:00' : api.fmtTime(t);
  $('#b-dur').textContent = player.now.mode === 'radio' ? 'Live' : api.fmtTime(d);
  if (!seeking && Number.isFinite(d) && d > 0) seekEl.value = Math.round((t / d) * 1000);
  seekEl.setAttribute('aria-valuetext', player.now.mode === 'radio' ? 'Live' : `${api.fmtTime(t)} of ${api.fmtTime(d)}`);
});
player.events.addEventListener('error', e => toast(e.detail));
player.events.addEventListener('blocked', () => toast('Press play to start the sound'));
player.events.addEventListener('ended', e => keepPlaying(e.detail.item));


// Space plays/pauses; ← and → jump 10 seconds in a record (radio is always live).
document.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (!player.now.item && !player.now.station) return;
  if (e.code === 'Space' && !['BUTTON', 'A'].includes(e.target.tagName)) { e.preventDefault(); player.toggle(); }
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && player.now.mode === 'record') {
    if (e.target.closest?.('.dial, .rail, .pills')) return;   // those scroll sideways with arrows
    e.preventDefault();
    player.seek(player.audioEl.currentTime + (e.key === 'ArrowRight' ? 10 : -10));
  }
});

const crateCount = () => { $('#crate-count').textContent = store.get('crate').length || ''; };
store.onChange(crateCount);
crateCount();
route();

// Installable app + opens offline. Only on https (or localhost while developing).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
