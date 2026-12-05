# Deadwax

Records from the Internet Archive's back room. Deadwax is a browser, player and radio for the Archive's free music: Great 78 Project shellac, Live Music Archive tapes, the Grateful Dead vault and netlabel releases.

Live and always up to date at [Deadwax.stream](https://deadwax.stream). Project inspired by [Orphaned Films](https://github.com/amponce/archive-movie-browser), which does the same for public-domain film.

## Author

UberGuidoZ (https://github.com/UberGuidoZ)

## What it does

- **Tonight's record.** A daily pick that everyone sees on the same day. Each weekday digs in a different crate: 78s on Sunday, live tapes on Monday, a Dead show on Friday.
- **On this day.** Live shows from the Live Music Archive recorded on today's date in past years.
- **Surprise me.** One click plays a random record from the 78s, live tapes or netlabels.
- **Radio.** 18 stations: 11 curated, 6 decades (1900s–1950s on 78), and Country Mile, which mixes country 78s, live bluegrass and Americana, and netlabel country. Every station runs a fixed schedule, so anyone tuned in hears the same record at the same moment. Pausing drops you out; pressing play rejoins live. The Radio link reopens the station you last listened to. Each station has a "coming up" guide and an `.m3u` export for VLC or Kodi.
- **Browse and search.** Filter by collection, decade and genre; sort by most played, oldest, newest or title; grid or list. Type-ahead search, and you can paste any archive.org link to jump straight to that record.
- **Record pages.** Tracklist, venue, label, license, notes and tags, plus "More like this" from the same artist or subject.
- **Player.** One persistent bar, lock-screen controls (Media Session), and it resumes where you stopped. "Keep listening" shows your unfinished records on the front page. Space plays and pauses; ← and → jump 10 seconds; screen readers hear each new track as it starts. When a record ends, Deadwax keeps playing: the next record in your crate, or something like it. The player's ⋯ menu has a share link, a sleep timer (end of track, 15, 30 or 60 minutes, with a short fade) and the keep-playing switch.
- **Install it.** Add Deadwax to your phone's home screen or install it from your browser's address bar, and it opens in its own window. It opens without a connection too, though the music still needs one.
- **Crate.** Save records, reorder them, play the crate as your own station, export a playlist, or share the whole crate as a link.

From Community audio (the Archive's open upload area), Deadwax only shows uploads marked with a Creative Commons license. Uploaders set those licenses themselves, so the site says so wherever that collection appears.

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
| `data/stations/` | Saved station files: each station's records and track lengths. Built by `scripts/build-stations.mjs`. |
| `js/player.js` | The single `<audio>` element, record vs. radio mode, resume and Media Session. |
| `js/store.js` | Crate and history in `localStorage`. |
| `sw.js`, `manifest.webmanifest`, `icons/` | Make Deadwax installable and let it open offline. `sw.js` always fetches the newest site files first, and never stores anything from archive.org. |
| `.github/workflows/test.yml` | Runs the tests on every push, read-only. |
| `js/app.js` | Hash router and the views. |

**The radio clock.** Time is cut into one-hour blocks counted from 1 Jan 2026 UTC. Each station has a fixed list of records, sorted by identifier. Within a block, record *k* is `list[hash(station, block, k) % list.length]`, and the station walks those records' tracks in order, using the lengths the Archive lists. Finding "now" means walking from the top of the hour until the current track. Every browser runs the same arithmetic on the same list, so they agree without a server.

**Station files.** Each station's list lives in `data/stations/<id>.json`: 150 records with their track lengths, picked each month from the station's 300 most-played (stations with several sources take an equal share from each). The picks depend only on the station and the month, so rebuilding within a month gives the same list, and each new month brings a different set. Tuning in is one download, and every listener has exactly the same list until you rebuild. If a station has no file, it falls back to asking the Archive live (slower, and listeners can drift apart if download rankings shift).

**Rebuilding.** The **Build radio stations** Action does it by itself on the 1st of every month: it rebuilds the files, checks them, commits them to `data/stations/` (the only folder it may change) and asks GitHub Pages to republish. To run it now: Actions tab → **Build radio stations** → **Run workflow** (you can name just some stations). A station that fails to build keeps its previous file, and the run is marked failed so you notice.

You can also build on your own computer with `npm run stations` (or `npm run stations -- shellac delta`) and commit `data/stations/` yourself.

Rebuilding changes what each station plays from then on.

**Adding a station.** Add an entry to `later` in `js/schedule.js` (so existing stations keep their frequencies) with an `id`, `name`, `blurb` and an Archive search query `q`, or `parts`, a list of searches that each supply an equal share of records, then build its file (`npm run stations -- <id>` or the Action with that id).

## Rights

The Internet Archive hosts and catalogs all the audio. Rights vary by record: many 78s are public domain, Live Music Archive tapes are shared with the bands' permission for non-commercial use, and netlabel releases usually carry Creative Commons licenses. Each record links back to its archive.org page, where the license is listed.

## License

MIT. See `LICENSE`.
