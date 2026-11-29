# Deadwax

Records from the Internet Archive's back room. Deadwax is a browser, player and radio for the Archive's free music: Great 78 Project shellac, Live Music Archive tapes, the Grateful Dead vault and netlabel releases.

Inspired by [Orphaned Films](https://github.com/amponce/archive-movie-browser), which does the same for public-domain film.

## Author

UberGuidoZ (https://github.com/UberGuidoZ)

## What it does

- **Tonight's record.** A daily pick that everyone sees on the same day. Each weekday digs in a different crate: 78s on Sunday, live tapes on Monday, a Dead show on Friday.
- **Radio.** 11 curated stations plus 6 decade stations (1900s–1950s on 78). Every station runs a fixed schedule, so anyone tuned in hears the same record at the same moment. Pausing drops you out; pressing play rejoins live. Each station has a "coming up" guide and an `.m3u` export for VLC or Kodi.
- **Browse and search.** Filter by collection, decade and genre; sort by most played, oldest, newest or title; grid or list. Type-ahead search, and you can paste any archive.org link to jump straight to that record.
- **Record pages.** Tracklist, venue, label, notes and tags, plus "More like this" from the same artist or subject.
- **Player.** One persistent bar, lock-screen controls (Media Session), and it resumes where you stopped. "Keep listening" shows your unfinished records on the front page. Space plays and pauses; ← and → jump 10 seconds; screen readers hear each new track as it starts.
- **Install it.** Add Deadwax to your phone's home screen or install it from your browser's address bar, and it opens in its own window. It opens without a connection too, though the music still needs one.
- **Crate.** Save records, reorder them, play the crate as your own station, export a playlist, or share the whole crate as a link.

No accounts, no cookies, no server. Your crate and history live in this browser's `localStorage`.

## Run it

It's a static site with no build step. ES modules need to be served over HTTP, so use any static server:

```sh
npm start              # npx serve on http://localhost:5173
# or
python3 -m http.server 5173
```

Run the tests (Node 20+):

```sh
npm test
```

## Deploy

Drop the folder on GitHub Pages, Cloudflare Pages, Netlify or any static host. There's nothing to configure.

## How it works

| File | Job |
| --- | --- |
| `js/api.js` | Calls the Archive's `advancedsearch.php` and `metadata/{id}` APIs (both allow cross-origin requests), picks one playable MP3/Ogg rendition per record, and parses track lengths. |
| `js/schedule.js` | Station definitions and the radio clock. |
| `js/player.js` | The single `<audio>` element, record vs. radio mode, resume and Media Session. |
| `js/store.js` | Crate and history in `localStorage`. |
| `sw.js`, `manifest.webmanifest`, `icons/` | Make Deadwax installable and let it open offline. `sw.js` always fetches the newest site files first, and never stores anything from archive.org. |
| `.github/workflows/test.yml` | Runs the tests on every push, read-only. |
| `js/app.js` | Hash router and the views. |

**The radio clock.** Time is cut into one-hour blocks counted from 1 Jan 2026 UTC. Each station's pool is its 250 most-downloaded records, sorted by identifier. Within a block, record *k* is `pool[hash(station, block, k) % pool.length]`, and the station walks those records' tracks in order, using the lengths the Archive lists. Finding "now" means walking from the top of the hour until the current track. Every browser runs the same arithmetic on the same data, so they agree without a server. If the Archive's download rankings shift a station's pool, listeners who loaded the pool at different times can briefly drift apart until they reload.

**Adding a station.** Add an entry to `curated` in `js/schedule.js` with an `id`, `name`, `blurb` and an Archive search query `q`.

## Rights

The Internet Archive hosts and catalogs all the audio. Rights vary by record: many 78s are public domain, Live Music Archive tapes are shared with the bands' permission for non-commercial use, and netlabel releases usually carry Creative Commons licenses. Each record links back to its archive.org page, where the license is listed.

## License

MIT. See `LICENSE`.
