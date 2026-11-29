// Thin client for the Internet Archive's public APIs.
// Both advancedsearch and metadata send CORS headers, so this runs in any browser.

const IA = 'https://archive.org';
// Music on the Archive is filed under two media types: "audio" for most of it,
// and "etree" for the Live Music Archive (including the Grateful Dead).
export const MUSIC = '(mediatype:audio OR mediatype:etree)';
const AUDIO_FORMATS = ['VBR MP3', 'MP3', '128Kbps MP3', '64Kbps MP3', 'Ogg Vorbis'];
const SEARCH_FIELDS = ['identifier', 'title', 'creator', 'year', 'date', 'downloads', 'collection', 'subject'];

let fetcher = (...a) => fetch(...a);
export function setFetcher(f) { fetcher = f; }
/** Same network hook the rest of the site uses (tests swap it out). */
export const request = (...a) => fetcher(...a);

const metaCache = new Map();
const searchCache = new Map();

export const thumb = id => `${IA}/services/img/${encodeURIComponent(id)}`;
export const detailsUrl = id => `${IA}/details/${encodeURIComponent(id)}`;
export const fileUrl = (id, name) =>
  `${IA}/download/${encodeURIComponent(id)}/${name.split('/').map(encodeURIComponent).join('/')}`;

export function first(v) { return Array.isArray(v) ? v[0] : v; }
export function list(v) { return v == null ? [] : Array.isArray(v) ? v : [v]; }

/** "06:36" | "1:02:03" | "396.52" -> seconds (0 when unknown) */
export function parseLength(v) {
  if (v == null || v === '') return 0;
  const s = String(v).trim();
  if (s.includes(':')) return s.split(':').reduce((acc, p) => acc * 60 + (parseFloat(p) || 0), 0);
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '–:––';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s).padStart(2, '0')}`;
}

/** Free text from the user, made safe to drop inside a Lucene query. */
export function escapeQuery(text) {
  return String(text).replace(/[\\+\-!(){}[\]^"~*?:/]|&&|\|\|/g, ' ').replace(/\s+/g, ' ').trim();
}

// Spam: the open "Community audio" upload area attracts cracked-software and
// keygen ads filed as audio. They are kept out of every search twice: in the
// query itself, and again by title/identifier when results come back.
const SPAM_PHRASES = [
  'with crack', 'full crack', 'crack with', 'crack free', 'crack download', 'crack activation',
  'crack keygen', 'crack serial', 'crack license', 'crack latest', 'crack full', 'crack for',
  'keygen', 'serial key', 'license key', 'licence key', 'activation key', 'activation code',
  'registration key', 'registration code', 'product key', 'license code', 'pre-activated',
  'mod apk', 'apk download', 'offline installer', 'full version download', 'free download for pc',
];
const SPAM_CLAUSE = `NOT (${['title', 'identifier'].map(f =>
  `${f}:(${SPAM_PHRASES.map(s => (s.includes(' ') ? `"${s}"` : s)).join(' OR ')})`).join(' OR ')})`;
const SPAM_RE = new RegExp(`(^|[^a-z])(${SPAM_PHRASES.map(s => s.replace(/[- ]/g, '[-_ ]?')).join('|')})([^a-z]|$)`, 'i');

// Only items the Archive lists a streamable audio format for. Spam uploads
// have none, so this catches them however they are worded.
const HAS_AUDIO = `format:(${AUDIO_FORMATS.map(f => `"${f}"`).join(' OR ')})`;

/** True for items that look like software spam rather than music. */
export function isSpam(d) {
  return SPAM_RE.test(`${d.title || ''} ${d.id || ''}`.replace(/[_-]+/g, ' '));
}

export async function search(q, { rows = 48, page = 1, sort = 'downloads desc' } = {}) {
  const p = new URLSearchParams({ q: `(${q}) AND ${HAS_AUDIO} AND ${SPAM_CLAUSE}`, rows, page, output: 'json' });
  SEARCH_FIELDS.forEach(f => p.append('fl[]', f));
  if (sort) p.append('sort[]', sort);
  const url = `${IA}/advancedsearch.php?${p}`;
  if (searchCache.has(url)) return searchCache.get(url);
  const job = fetcher(url).then(r => {
    if (!r.ok) throw new Error(`Archive search failed (${r.status})`);
    return r.json();
  }).then(j => {
    const raw = (j.response?.docs ?? []).map(normalizeDoc);
    const docs = raw.filter(d => !isSpam(d));
    // fetched: how many the Archive sent (for paging); dropped: spam we removed (for counts)
    return { total: j.response?.numFound ?? 0, docs, fetched: raw.length, dropped: raw.length - docs.length };
  });
  searchCache.set(url, job);
  job.catch(() => searchCache.delete(url));
  return job;
}

function normalizeDoc(d) {
  return {
    id: d.identifier,
    title: first(d.title) || d.identifier,
    creator: list(d.creator).join(', '),
    year: d.year ? String(first(d.year)) : (first(d.date) || '').slice(0, 4),
    downloads: d.downloads || 0,
    collection: list(d.collection),
    subject: list(d.subject),
  };
}

/** Pick one playable rendition and return its tracks in order. */
export function pickTracks(files = [], id) {
  const audio = files.filter(f => f.name && !/(_sample|_spectrogram)/i.test(f.name));
  for (const fmt of AUDIO_FORMATS) {
    const set = audio.filter(f => f.format === fmt);
    if (!set.length) continue;
    return set
      .map(f => ({
        id,
        file: f.name,
        title: f.title || f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
        track: parseInt(String(f.track || '').split('/')[0], 10) || 0,
        length: parseLength(f.length),
        creator: f.creator || f.artist || '',
      }))
      .sort((a, b) => (a.track || 1e9) - (b.track || 1e9) || a.file.localeCompare(b.file, undefined, { numeric: true }));
  }
  return [];
}

export async function item(id) {
  if (metaCache.has(id)) return metaCache.get(id);
  const job = fetcher(`${IA}/metadata/${encodeURIComponent(id)}`).then(r => {
    if (!r.ok) throw new Error(`Couldn't load ${id} (${r.status})`);
    return r.json();
  }).then(j => {
    if (!j || !j.metadata) throw new Error(`No item called “${id}” on the Archive`);
    const m = j.metadata;
    const tracks = pickTracks(j.files, id);
    const creator = list(m.creator).join(', ');
    tracks.forEach(t => { if (!t.creator) t.creator = creator; t.album = first(m.title) || id; });
    return {
      id,
      title: first(m.title) || id,
      creator,
      date: first(m.date) || first(m.year) || '',
      year: String(first(m.year) || first(m.date) || '').slice(0, 4),
      description: list(m.description).join('\n\n'),
      collection: list(m.collection),
      subject: list(m.subject).flatMap(s => String(s).split(/\s*;\s*/)).filter(Boolean),
      venue: first(m.venue) || first(m.coverage) || '',
      label: first(m.publisher) || first(m['label']) || '',
      licenseUrl: first(m.licenseurl) || '',
      rights: first(m.rights) || '',
      mediatype: m.mediatype,
      tracks,
      duration: tracks.reduce((s, t) => s + t.length, 0),
    };
  });
  metaCache.set(id, job);
  job.catch(() => metaCache.delete(id));
  return job;
}

/**
 * A readable name for a license link, e.g.
 * https://creativecommons.org/licenses/by-nc-sa/4.0/ -> "CC BY-NC-SA 4.0".
 * Unknown links come back as "See license" so the link still shows.
 */
export function licenseLabel(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  let m = u.match(/creativecommons\.org\/licenses\/([a-z-]+)\/(\d+(?:\.\d+)?)/i);
  if (m) return `CC ${m[1].toUpperCase()} ${m[2]}`;
  m = u.match(/creativecommons\.org\/licenses\/([a-z-]+)/i);
  if (m) return `CC ${m[1].toUpperCase()}`;
  if (/creativecommons\.org\/publicdomain\/zero/i.test(u)) return 'CC0 (public domain dedication)';
  if (/creativecommons\.org\/publicdomain\/mark/i.test(u)) return 'Public domain';
  if (/gnu\.org\/licenses\/gpl/i.test(u)) return 'GNU GPL';
  return 'See license';
}

// Live Music Archive identifiers carry the show date (gd80-11-28…, band2003-11-28…),
// so today's month and day finds shows from every year.
export function showYear(id, mmdd, thisYear = new Date().getFullYear()) {
  const m = String(id).match(new RegExp(`(?:^|[^0-9])(\\d{4}|\\d{2})-${mmdd}(?![0-9])`));
  if (!m) return 0;
  const y = m[1].length === 4 ? +m[1] : (+m[1] >= 40 ? 1900 : 2000) + +m[1];
  return y >= 1940 && y < thisYear ? y : 0;
}
/** Accepts an identifier or any archive.org details/download/embed link. */
export function parseArchiveLink(text) {
  const s = String(text || '').trim();
  const m = s.match(/archive\.org\/(?:details|download|embed|metadata)\/([^/?#\s]+)/i);
  return m ? decodeURIComponent(m[1]) : null;
}
