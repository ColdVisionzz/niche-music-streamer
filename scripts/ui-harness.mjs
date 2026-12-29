// UI harness: runs the app in headless Chromium against a fake Navidrome (/rest) and sidecar (/niche),
// for screenshots and checks without a backend. Nothing leaves the machine: /rest and /niche are answered
// by route mocks, other localhost requests (vite) pass, everything else is aborted.
//
// usage:
//   cd frontend && npx vite --port 5190 &
//   BASE=http://localhost:5190 node scripts/ui-harness.mjs /tmp/out home albums album/al1 "@click:.play-button" now
// Prints each route's horizontal overflow, PAGEERROR / CONSOLE errors, and writes numbered PNGs to the out dir.
// Playwright is not a dependency: `npx -y playwright@latest install chromium`, then point PLAYWRIGHT_DIR at the
// node_modules that holds it (e.g. ~/.npm/_npx/<hash>/node_modules) if `import('playwright')` can't find it.
//
// env:
//   BASE            dev server to drive (default http://localhost:5173)
//   PLAYWRIGHT_DIR  node_modules dir to load playwright from when it isn't resolvable from here
//   CHROME          browser executable (default: playwright's own chromium)
//   WEBKIT=1        Safari's engine, as in the Mac app (DESKTOP only: `playwright install webkit`)
//   ALPHA=1         covers that aren't known to be opaque, so what is behind them is painted too: Safari on a
//                   Mac treats every cover that isn't a JPEG so, and no other browser here does
//   PLACEHOLDERS=1  every cover has a placeholder, magenta, so any of it that shows is easy to see
//   DESKTOP=1       mouse, no touch, 2x scale; otherwise an iPhone 13 (touch, CDP gestures)
//   W, H            viewport (default 390x844)
//   START           route loaded before the steps (default albums)
//   SCROLLBARS=1    show scrollbars, which headless Chromium hides
//   REDUCED=1       prefers-reduced-motion: reduce
//   TONE=1          the audio is a minute of moving tones and noise, not silence, so the visualizer draws
//                   (DESKTOP only, and it hooks up on the first play click)
//   ADMIN=0         signed-in user is not an admin
//   NOW=0|1|2       friends in getNowPlaying: none, one with two players, two (default 2)
//   STARRED         comma-separated starred song ids (default al1-s2,al5-s0); stars persist across @reload
//   ART=1           larger geometric covers and shorter names, for screenshots
//   FAILSTAR=1      star/unstar answer with a Subsonic error
//   EMPTY=1         no plays and no picks
//   SPARSE=1        drop the dense day-by-day last year from the history
//   SLOW=ms         delay getArtist, getArtistInfo2 and artist covers
//   KEYWAIT=ms      wait after @key and @tapxy (default 250)
//   DRAGSHOT=1      @drag also shoots drag-mid.png mid-drag
//   BIG=1           a large library: 180 artists, 500 albums, several thousand songs, tens of thousands of plays over 3 years
//   CPU=4           CPU throttling through CDP (a mid-range phone)
//   HEADED=1        open a visible window and keep it open until you close it: a clickable preview on mocks
//   PROFILE=1       each @perf step also writes <out>/<label>.cpuprofile (open in DevTools' Performance panel)
//
// steps (argv after the out dir):
//   <route>                      goto #/<route>, log overflow, screenshot
//   @full                        toggle full-page screenshots
//   @shot:<name>                 screenshot as NN-<name>.png
//   @wait:<ms>                   sleep
//   @reload                      reload the page (mock state such as stars survives)
//   @vp:<w>x<h>                  resize the viewport
//   @js:<expr>                   evaluate in the page and print the result
//   @jsfile:<path>               evaluate a file's contents in the page and print the result
//   @click:<sel>                 click the first match
//   @download:<sel>              click and save the download it starts into the out dir, by its own name
//   @rclick:<sel> / @srclick:<sel>  right-click / shift+right-click
//   @hover:<sel>                 hover
//   @tap:<sel>                   tap (touch contexts)
//   @tapxy:<x>,<y>               tap at a point
//   @type:<text>                 type into the focused element
//   @key:<key>                   press a key, e.g. @key:Space, @key:Shift+ArrowRight
//   @press:<sel>:<ms>            touch held still for ms, then lifted (mouse on DESKTOP)
//   @swipe:<sel>:<dx>:<dy>:<ms>  drag from the element's centre (touch, or mouse on DESKTOP)
//   @swipehold:<sel>:<dx>:<dy>:<ms>  the same, screenshot before lifting
//   @drag:<from>|<to>            mouse drag from one element to another, vertically
//   @aria:<sel>                  print the element's accessibility snapshot (Playwright ariaSnapshot)
//   @unnamed                     list interactive accessibility nodes with no name
//   @tabs:<n>                    press Tab n times, printing what takes focus and whether it shows
//   @cold                        reload as a first visit: IndexedDB and localStorage emptied
//   @perf:<label>                measure the next step: longest long task, total blocking time, long tasks,
//                                time to first content (a measured route skips its overflow log and screenshot);
//                                a table at the end and <out>/perf.json
//   e.g. BIG=1 CPU=4 START=home ... /tmp/out @perf:home-cold @cold @perf:home-warm @reload @perf:albums albums
import fs from 'fs'
import zlib from 'zlib'
import { createRequire } from 'module'

let pw
try {
  pw = await import('playwright')
} catch {
  try {
    pw = createRequire((process.env.PLAYWRIGHT_DIR ?? '.') + '/')('playwright')
  } catch {
    console.error('playwright not found. Run `npx -y playwright@latest install chromium`, then set PLAYWRIGHT_DIR to the node_modules that holds playwright.')
    process.exit(1)
  }
}
const { chromium, webkit, devices } = pw.chromium ? pw : pw.default

const BASE = process.env.BASE ?? 'http://localhost:5173'
const out = process.argv[2] ?? 'out'
const routes = process.argv.slice(3)
fs.mkdirSync(out, { recursive: true })

// --- fake library: 13 artists, 49 albums (al36..al48 never played), 12 songs each; BIG=1 swaps in big() below
const BIG = process.env.BIG ? big() : null
const ART = !!process.env.ART
const words = ['Blue', 'Night', 'Glass', 'Static', 'Ocean', 'Velvet', 'Iron', 'Paper', 'Silent', 'Golden', 'Hollow', 'Electric']
const artists = BIG?.artists ?? Array.from({ length: 12 }, (_, i) => ({ id: 'ar' + i, name: `${words[i]} ${['Band', 'Collective', 'Orchestra'][i % 3]}`, albumCount: 4 }))
const G = ['Shoegaze', 'Hip-Hop', 'Electronic', 'Rock', 'Jazz', 'Ambient', 'Shoegaze', 'Electronic', 'Rock', 'Shoegaze', 'Jazz', 'Rock', 'Krautrock', 'Post-Punk', 'Folk', 'Dub', 'Trip-Hop', 'IDM', 'Noise', 'Soul']
const genreOf = (i) => i % 11 === 5 ? {} : i % 9 === 4 ? { genre: 'Shoegaze', genres: [{ name: 'Shoegaze' }, { name: 'Dream Pop' }] } : i % 13 === 7 ? { genre: 'electronic; Ambient' } : { genre: G[i % G.length] }
const albums = BIG?.albums ?? Array.from({ length: 48 }, (_, i) => {
  const ar = artists[i % 12]
  return { id: 'al' + i, name: `${words[(i * 5) % 12]} ${words[(i * 7 + 3 + Math.floor(i / 12)) % 12]}${!ART && i % 4 === 0 ? ' and the Very Long Album Title That Wraps' : ''}`, artist: ar.name, artistId: ar.id, coverArt: 'al' + i, songCount: 10, duration: 2400, year: 1970 + i, ...genreOf(i), created: i >= 30 && i < 36 ? new Date(Date.now() - (i - 29) * 2 * 86400e3).toISOString() : '2025-01-01T00:00:00Z', playCount: i >= 30 ? 0 : i }
})
// An artist with a single album.
if (!BIG) artists.push({ id: 'ar12', name: 'Lone Drone', albumCount: 1 })
if (!BIG) albums.push({ id: 'al48', name: 'Only One', artist: 'Lone Drone', artistId: 'ar12', coverArt: 'al48', songCount: 10, duration: 2400, genre: 'Noise', created: '2025-01-01T00:00:00Z', playCount: 0 })
const PINK = 'data:image/gif;base64,R0lGODlhAQABAPAAAP8A/wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=='
// Two artists' album under one joint name, one by someone with no other record, and guests (lib/people.ts).
const joint = (id, name, artist, year) => ({ id, name, artist, artistId: 'j-' + id, artists: [{ id: 'j-' + id, name: artist }], coverArt: id, songCount: 12, duration: 2400, year, genre: 'Electronic', created: '2025-01-01T00:00:00Z', playCount: 0 })
if (!BIG) albums.push(joint('al49', 'Crossing', 'Blue Band & Night Collective', 2022), joint('al50', 'Good Weather', 'Blue Band & Mira', 2020))
const GUESTS = { 'al2-s1': ' (feat. Night Collective)', 'al3-s5': ' (feat. Night Collective & Guesthouse)' }
const songsOf = BIG ? (al) => BIG.songs.get(al.id) ?? [] : (al) => Array.from({ length: 12 }, (_, t) => ({ id: `${al.id}-s${t}`, title: ['Arcade', 'Lowlight', 'Morning Static', 'Hum', 'Zero Weather', 'Kite', 'Undertow', 'Fever Dream', 'Cold Open', 'Paper Moon', 'Exit Signs', 'Velvet Hour'][(t * 5 + +al.id.slice(2)) % 12] + (!ART && t === 3 ? ' (extended mix with a long name in brackets)' : '') + (GUESTS[`${al.id}-s${t}`] ?? ''), album: al.name, albumId: al.id, artist: al.artist, artistId: al.artistId, track: t + 1, discNumber: 1, year: al.year, duration: 180 + t * 13, coverArt: al.coverArt, suffix: 'flac', bitRate: 1411, replayGain: { trackGain: -4 - (t % 6), trackPeak: 0.98, albumGain: -7.4, albumPeak: 1 } }))
const allSongs = albums.flatMap(songsOf)
if (BIG) console.log(`BIG: ${artists.length} artists, ${albums.length} albums, ${allSongs.length} songs, ${BIG.page.rows.length} plays`)

// ART=1: a flat two- or three-colour geometric cover per id.
function art(n, x, y) {
  const hue = (h, s, l) => [0, 8, 4].map((k) => { const a = (k + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(a - 3, 9 - a, 1)))) })
  const h = (n * 47 + 200) % 360
  const bg = hue(h, 0.45, n % 3 === 1 ? 0.82 : 0.16), main = hue((h + 30 + (n % 4) * 50) % 360, 0.75, 0.58), extra = hue((h + 180) % 360, 0.5, 0.42)
  const d = Math.hypot(x - 0.5, y - 0.5)
  switch (n % 6) {
    case 0: return Math.hypot(x - 0.5, y - 0.4) < 0.24 ? main : y > 0.64 && Math.floor(y * 28) % 2 ? extra : bg
    case 1: return d < 0.05 ? extra : d < 0.4 && Math.floor(d * 20) % 2 ? main : bg
    case 2: return y > 0.62 + 0.16 * Math.sin(x * 9 + n) ? extra : y > 0.42 + 0.1 * Math.sin(x * 6 + n * 2) ? main : bg
    case 3: return Math.abs(x - 0.5) < (y - 0.18) * 0.55 && y < 0.8 ? (x > 0.5 ? extra : main) : bg
    case 4: return Math.hypot((x * 4) % 1 - 0.5, (y * 4) % 1 - 0.5) < 0.12 + 0.3 * y ? (Math.floor(x * 4) === n % 4 ? extra : main) : bg
    default: return Math.floor((x + y) * 5) % 3 === 0 ? main : Math.floor((x - y + 1) * 5) % 4 === 0 ? extra : bg
  }
}
// A 64 px diagonal gradient per id, so covers differ and the theme has colour to pick.
function png(id) {
  const n = parseInt(id.replace(/\D/g, '') || '0')
  const r = (n * 67) % 256, g = (n * 131) % 256, b = (n * 199) % 256
  const w = ART ? 480 : 64
  const raw = Buffer.alloc((w * 3 + 1) * w)
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3
    if (ART) { [raw[o], raw[o + 1], raw[o + 2]] = art(n, x / w, y / w); continue }
    const k = (x + y) / (2 * w)
    raw[o] = r * (1 - k) + 255 * k * 0.3; raw[o + 1] = g; raw[o + 2] = b * k + 40
  }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 2
  // One pixel in the middle a hair short of opaque: enough for the browser to paint what is behind.
  let data = raw
  if (process.env.ALPHA) {
    ihdr[9] = 6
    data = Buffer.alloc((w * 4 + 1) * w)
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      raw.copy(data, y * (w * 4 + 1) + 1 + x * 4, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3)
      data[y * (w * 4 + 1) + 4 + x * 4] = x === w / 2 && y === w / 2 ? 254 : 255
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(data)), chunk('IEND', Buffer.alloc(0))])
}
// Four minutes of silence, 8 kHz mono. TONE=1: a minute of three tones gliding between 50 Hz and 6 kHz
// over a little noise, pulsing twice a second, at 16 kHz, so the visualizer has something to draw.
function wav(sec = 240, rate = 8000, sample = () => 0) {
  const n = rate * sec, b = Buffer.alloc(44 + n)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40)
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(sample(i / rate) * 100)
  return b
}
function tones() {
  const ph = [0, 0, 0]
  return (t) => {
    let v = 0
    ph.forEach((_, k) => {
      ph[k] += (2 * Math.PI * 50 * 2 ** (3.5 + 3.4 * Math.sin(t * (0.21 + 0.13 * k) + 2 * k))) / 16000
      v += Math.sin(ph[k]) / 4
    })
    return v * (0.55 + 0.45 * Math.abs(Math.sin(2 * Math.PI * t))) + (Math.random() - 0.5) * 0.3
  }
}
const WAV = process.env.TONE ? wav(60, 16000, tones()) : wav()
// Answers Range requests, so the audio element can seek.
function serveWav(r) {
  const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers()['range'] ?? '')
  if (!m) return r.fulfill({ body: WAV, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' } })
  const start = +m[1], end = m[2] ? +m[2] : WAV.length - 1
  return r.fulfill({ status: 206, body: WAV.subarray(start, end + 1), contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${WAV.length}` } })
}

// Hearts live here, in the harness process, so they survive a page reload.
const starred = new Set((process.env.STARRED ?? 'al1-s2,al5-s0').split(',').filter(Boolean))
const SLOW = +(process.env.SLOW ?? 0)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ADMIN = process.env.ADMIN !== '0'
const daysAgo = (d) => new Date(Date.now() - d * 86400e3).toISOString()
// Wishes from the last month or so; w9 matches a library album (home's request news), w9..w11 were added lately.
const WISHES = [
  { id: 'w12', artist: 'Grouper', name: 'Ruins', year: 2014, by: 'owner', at: daysAgo(3), up: 3, down: 0, mine: 1 },
  { id: 'w9', artist: albums[40].artist, name: albums[40].name, by: 'owner', at: daysAgo(36), up: 2, down: 0, mine: 1, resolved: { outcome: 'added', by: 'owner', at: daysAgo(2) } },
  { id: 'w10', artist: 'Broadcast', name: 'Tender Buttons', by: 'owner', at: daysAgo(33), up: 1, down: 0, mine: 1, resolved: { outcome: 'added', by: 'owner', at: daysAgo(1) } },
  { id: 'w11', artist: 'Stereolab', name: 'Emperor Tomato Ketchup', by: 'alice', at: daysAgo(33), up: 1, down: 0, mine: 0, resolved: { outcome: 'added', by: 'owner', at: daysAgo(1) } },
  { id: 'w1', artist: 'Some Artist', name: 'Some Album With A Long Title', note: 'please add this, it is very good and I have been waiting', by: 'alice', at: daysAgo(40), up: 3, down: 1, mine: 1 },
  { id: 'w2', artist: 'Other', name: 'Thing', by: 'owner', at: daysAgo(39), up: 0, down: 0, mine: 0, resolved: { outcome: 'added', by: 'owner', at: daysAgo(38) } },
  { id: 'w3', artist: 'Broadcast', name: 'Haha Sound', year: 2003, note: 'The UK pressing, not the reissue with bonus tracks. It is the one with the original mastering and it sounds much warmer than everything that came after it.', by: 'mara', at: daysAgo(37), up: 5, down: 0, mine: 0 },
  { id: 'w4', artist: 'Stereolab', name: 'Dots and Loops', year: 1997, by: 'alice', at: daysAgo(35), up: 1, down: 2, mine: -1 },
  { id: 'w5', artist: 'Blue Band', name: 'Blue Static and the Very Long Album Title That Wraps', by: 'kit', at: daysAgo(34), up: 2, down: 0, mine: 0 },
  { id: 'w6', artist: 'Cocteau Twins', name: 'Heaven or Las Vegas', year: 1990, note: 'yes', by: 'mara', at: daysAgo(32), up: 0, down: 0, mine: 0 },
  { id: 'w7', artist: 'Some Very Long Artist Name That Goes On', name: 'Untitled', by: 'a_member_with_a_long_username', at: daysAgo(31), up: 0, down: 1, mine: 0, resolved: { outcome: 'declined', by: 'owner', at: daysAgo(29) } },
  { id: 'w8', artist: 'Slowdive', name: 'Souvlaki', year: 1993, by: 'owner', at: daysAgo(27), up: 4, down: 1, mine: 1 },
]

function rest(endpoint, q) {
  const ok = (o) => ({ 'subsonic-response': { status: 'ok', version: '1.16.1', ...o } })
  switch (endpoint) {
    case 'ping': case 'getLicense': case 'scrobble': case 'startScan': return ok({})
    case 'star': case 'unstar':
      if (process.env.FAILSTAR) return { 'subsonic-response': { status: 'failed', error: { code: 0, message: 'star refused' } } }
      q.getAll('id').forEach((id) => (endpoint === 'star' ? starred.add(id) : starred.delete(id)))
      return ok({})
    case 'getStarred2': return ok({ starred2: { song: allSongs.filter((x) => starred.has(x.id)) } })
    case 'getLyricsBySongId': {
      // Track 1, 5, 9 (t % 4 === 0): plain and synced (a line every 2 s, with an instrumental gap); 3, 7, 11: plain only; even tracks: none.
      const t = +q.get('id').split('-s')[1]
      if (t % 2) return ok({ lyricsList: { structuredLyrics: [] } })
      if (t % 4 === 2) return ok({ lyricsList: { structuredLyrics: [{ lang: 'eng', synced: false, line: ['plain words only', 'no times here', '', 'a second verse'].map((value) => ({ value })) }] } })
      const words = ['the lights are low tonight', 'and every window hums', 'a radio in another room', 'plays the song that never comes', '', 'we walked along the static', 'the paper moon was thin', 'and somewhere a long line of words that goes on and on until it has to wrap around the box', 'the morning let us in']
      return ok({ lyricsList: { structuredLyrics: [{ lang: 'eng', synced: false, line: words.map((value) => ({ value })) }, { lang: 'eng', synced: true, line: Array.from({ length: 60 }, (_, i) => ({ start: i * 2000, value: words[i % words.length] })) }] } })
    }
    case 'getNowPlaying': {
      const n = +(process.env.NOW ?? 2)
      const at = (al, t, username, minutesAgo, playerId) => ({ ...songsOf(albums[al])[t], username, minutesAgo, playerId, playerName: 'niche' })
      const friends = [at(4, 3, 'alice', 0, 2), at(4, 1, 'alice', 6, 3), at(9, 0, ART ? 'kit' : 'a_member_with_a_long_username', 3, 4)]
      return ok({ nowPlaying: { entry: [at(0, 0, 'owner', 0, 1), ...friends.slice(0, n === 0 ? 0 : n === 1 ? 2 : 3)] } })
    }
    case 'getUser': return ok({ user: { username: 'owner', adminRole: ADMIN } })
    case 'getAlbumList2': { const off = +(q.get('offset') ?? 0); return ok({ albumList2: { album: albums.slice(off, off + Math.min(500, +(q.get('size') ?? 10))) } }) }
    case 'getArtists': return ok({ artists: { index: [{ name: 'B', artist: artists.slice(0, 6) }, { name: 'S', artist: artists.slice(6) }] } })
    case 'getArtist': { const ar = artists.find((a) => a.id === q.get('id')); return ok({ artist: { ...ar, album: albums.filter((a) => a.artistId === ar?.id) } }) }
    case 'getArtistInfo2': return ok({ artistInfo2: { biography: 'A band from somewhere. '.repeat(20) } })
    // Album notes like Last.fm's, by id: al0, al3, … long with links; al1, al4, … one line; al2, al5, … none.
    case 'getAlbumInfo2': {
      const n = +(q.get('id') ?? '').slice(2), url = `https://www.last.fm/music/x/al${n}`
      if (n % 3 === 2) return ok({ albumInfo: {} })
      if (n % 3 === 1) return ok({ albumInfo: { notes: 'Recorded in one night &amp; mixed the next.' } })
      return ok({ albumInfo: { notes: 'The <b>second</b> record, made in a cold flat over one winter. '.repeat(14) + `<a href="${url}">Read more on Last.fm</a>. User-contributed text is available under the Creative Commons By-SA License; additional terms may apply.`, musicBrainzId: '8a3f1c2e-1b2c-4d5e-9f00-0123456789ab', lastFmUrl: url + '?utm_source=navidrome' } })
    }
    case 'getAlbum': { const al = albums.find((a) => a.id === q.get('id')); return al ? ok({ album: { ...al, song: songsOf(al) } }) : { 'subsonic-response': { status: 'failed', error: { code: 70, message: 'not found' } } } }
    case 'search3': {
      const s = q.get('query') ?? ''
      if (!s) { const off = +q.get('songOffset'), size = +q.get('songCount'); return ok({ searchResult3: { song: allSongs.slice(off, off + size) } }) }
      const m = (x) => x.toLowerCase().includes(s.toLowerCase())
      return ok({ searchResult3: { artist: artists.filter((a) => m(a.name)), album: albums.filter((a) => m(a.name)).slice(0, 12), song: allSongs.filter((x) => s.toLowerCase().split(' ').every((w) => `${x.title} ${x.artist} ${x.album}`.toLowerCase().includes(w))).slice(0, 30) } })
    }
  }
  return ok({})
}

// --- play history: rows of [uts, artist index, album index, track index]
const now = Math.floor(Date.now() / 1000)
const DAYS = 86400
const dayAt = (d, hour) => new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - d, hour).getTime() / 1000
const rowsOf = () => {
  if (process.env.EMPTY) return []
  const r = []
  // Artists 9-11 are new this year: their plays before it go to artists 5-7 (wrapped's new artists).
  const yearStart = new Date(new Date().getFullYear(), 0, 1).getTime() / 1000
  const add = (al, uts, t) => { if (uts < yearStart && al % 12 >= 9) al -= 4; r.push([uts, al % 12, al, al * 12 + (t % 12)]) }
  // last two weeks: whole albums, and three left partway
  for (let d = 0; d < 6; d++) for (let t = 0; t < 10; t++) add(d, now - d * 2 * DAYS - 3600 - t * 240, t)
  ;[[6, 3], [8, 2], [9, 4]].forEach(([al, n], k) => { for (let t = 0; t < n; t++) add(al, now - (k + 1) * DAYS - t * 240, t) })
  // a long tail over two years, and two albums played a lot half a year ago
  for (let i = 0; i < 160; i++) add((i * 5) % 30, now - (20 + i * 4) * DAYS, i)
  for (let i = 0; i < 30; i++) { add(12, now - 200 * DAYS - i * 300, i); add(13, now - 260 * DAYS - i * 300, i) }
  // A dense last year: days 0..3 played (a streak of 4 counting today), day 4 empty, days 40..62 a
  // 23-day run, elsewhere ~55 % of days, a few heavy ones, many at night.
  if (!process.env.SPARSE) for (let d = 0; d < 365; d++) {
    const h = (d * 2654435761) % 1000
    const on = d <= 3 || (d >= 40 && d <= 62) || (d !== 4 && d !== 39 && d !== 63 && h < 550)
    if (!on) continue
    const n = 1 + (h % 7) + (h % 13 === 0 ? 25 : 0)
    const t0 = d === 0 ? now - 600 : dayAt(d, [20, 23, 22, 7, 23, 19][d % 6])
    for (let t = 0; t < n; t++) add((d * 7 + t) % 36, Math.floor(t0 - t * (d === 0 ? 5 : 200)), t)
  }
  // a loop day: one song 17 times one evening 200 days ago
  { const t0 = dayAt(200, 22); for (let t = 0; t < 17; t++) add(21, t0 + t * 230, 5) }
  // on this day: one and two years ago, three months ago
  const on = (y, m) => { const d = new Date(); return Math.floor(new Date(d.getFullYear() - y, d.getMonth() - m, d.getDate(), 21).getTime() / 1000) }
  add(14, on(1, 0), 0); add(15, on(2, 0), 1); add(16, on(0, 3), 2)
  // mixed sessions a few minutes apart (home's mixes): album 1's artist with 5's and 19's, and with 10's
  for (let d = 0; d < 5; d++) { const t0 = now - (40 + d * 9) * DAYS; add(1, t0, d); add(5, t0 - 300, d); add(19, t0 - 600, d) }
  for (let d = 0; d < 3; d++) { const t0 = now - (45 + d * 11) * DAYS; add(1, t0, d); add(10, t0 - 300, d) }
  // two more clusters of artists played together, a few hours off the day
  for (let d = 0; d < 8; d++) { const t0 = now - (3 + d * 5) * DAYS - 5 * 3600; [2, 3, 4, 14, 15, 16].forEach((al, k) => add(al, t0 - k * 240, d + k)) }
  for (let d = 0; d < 8; d++) { const t0 = now - (4 + d * 6) * DAYS - 8 * 3600; [6, 8, 9, 11, 18, 20].forEach((al, k) => add(al, t0 - k * 240, d + k)) }
  return r.sort((a, b) => b[0] - a[0])
}
// The shelf for later: three albums, one of them mostly heard since.
const isoDay = (ago) => new Date(Date.now() - ago * 86400e3 - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 10)
const GUESS = process.env.EMPTY ? {} : { [isoDay(0)]: [{ who: 'alice', score: 612, marks: '1101110110' }, { who: 'kit', score: 348, marks: '0101100100' }], [isoDay(1)]: [{ who: 'owner', score: 540, marks: '1101100110' }, { who: 'alice', score: 405, marks: '1001100100' }] }
const LATER = Object.fromEntries((process.env.EMPTY ? [] : [40, 41, 3]).flatMap((i, n) => (albums[i] ? [[albums[i].id, { artist: albums[i].artist, name: albums[i].name, year: albums[i].year, at: new Date(Date.now() - (n + 1) * 40 * 86400e3).toISOString() }]] : [])))
const playPage = BIG?.page ?? { user: 'owner', artists: artists.map((a) => a.name), albums: albums.map((a) => a.name), tracks: allSongs.map((s) => s.title), rows: rowsOf() }

// BIG=1: a large library. 180 artists (a few with many albums), 500 albums, several thousand songs,
// tens of thousands of plays over three years in sessions: albums played through or left partway, shuffles
// over a favourite artist and those of the same genre, and ~8 % of plays of albums the library doesn't have (old imports).
// Seeded, so every run is the same library; under a second to build.
function big() {
  let seed = 72
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)]
  const W1 = ['Blue', 'Night', 'Glass', 'Static', 'Ocean', 'Velvet', 'Iron', 'Paper', 'Silent', 'Golden', 'Hollow', 'Electric', 'Cold', 'Summer', 'Neon', 'Black', 'Crystal', 'Desert', 'Lunar', 'Broken', 'Wild', 'Quiet', 'Red', 'Northern', 'Distant', 'Sugar', 'Copper', 'Polar', 'Secret', 'Burning', 'Pale', 'Hidden', 'Stereo', 'Magnetic', 'Tender', 'Fading', 'Sonic', 'Salt', 'Amber', 'Echo']
  const W2 = ['Band', 'Collective', 'Orchestra', 'Trio', 'Machine', 'Club', 'Society', 'Choir', 'Ghosts', 'Horses', 'Kids', 'Waves', 'Lights', 'Rooms', 'Hearts', 'Wolves']
  const T = ['Arcade', 'Lowlight', 'Morning', 'Hum', 'Weather', 'Kite', 'Undertow', 'Fever', 'Open', 'Moon', 'Signs', 'Hour', 'River', 'Glow', 'Drift', 'Static', 'Heat', 'Snow', 'Window', 'Garden', 'Motel', 'Signal', 'Tide', 'Wire', 'Halo', 'Ritual', 'Dust', 'Mirror', 'Engine', 'Shadow']
  const GENRES = ['Shoegaze', 'Hyperpop', 'Cloud Rap', 'Hip-Hop', 'Trip-Hop', 'Electropop', 'IDM', 'Dream Pop', 'Breakcore', 'Electronic', 'Ambient', 'Post-Rock', 'Rock', 'Vaporwave', 'Jazz', 'Techno', 'Krautrock', 'Dub', 'R&B', 'City Pop', 'Folk', 'Bossa Nova']
  const artists = [], names = new Set()
  while (artists.length < 180) {
    const i = artists.length
    let name = `${pick(W1)} ${pick(W2)}`
    if (i % 17 === 3) name = 'The ' + name
    if (i % 23 === 5) name = `${pick(W1)} & ${pick(W1)}` // credited pairs
    if (i % 29 === 7) name = name.replace(/o/, 'ö')
    if (names.has(name)) continue
    names.add(name)
    artists.push({ id: 'ar' + i, name, albumCount: 0, genre: GENRES[Math.floor(rnd() ** 1.5 * GENRES.length)] })
  }
  // Who guests on whose songs, and who is played after whom: mostly those of one's own genre.
  const circle = (ar) => (rnd() < 0.85 ? pick(artists.filter((x) => x.genre === ar.genre)) : pick(artists))
  const now = Math.floor(Date.now() / 1000), DAY = 86400
  const albums = [], songs = new Map(), byArtist = artists.map(() => [])
  for (let i = 0; i < 500; i++) {
    // Every artist gets one, then favourites (low ids) get more: ar1 ends up with a shelf.
    const ai = i < artists.length ? i : Math.floor(rnd() ** 2.2 * 60)
    const ar = artists[ai]
    ar.albumCount++
    const r = rnd()
    const genre = r < 0.05 ? {} : r < 0.15 ? { genre: ar.genre, genres: [{ name: ar.genre }, { name: pick(GENRES) }] } : r < 0.2 ? { genre: `${ar.genre.toLowerCase()}; ${pick(GENRES)}` } : { genre: ar.genre }
    const n = r < 0.04 ? 4 : 7 + Math.floor(rnd() * 13)
    const year = 1965 + Math.floor(rnd() * 61)
    // Added over three years; 20 of them in the last 90 days.
    const created = new Date((now - (i % 25 === 0 ? Math.floor(rnd() * 90) : 90 + Math.floor(rnd() * 1000)) * DAY) * 1000).toISOString()
    const al = { id: 'al' + i, name: `${pick(W1)} ${pick(T)}${i % 11 === 0 ? ' (Deluxe Edition)' : i % 13 === 0 ? ' and the Very Long Album Title That Wraps' : ''}`, artist: ar.name, artistId: ar.id, coverArt: 'al' + i, songCount: n, duration: 0, year, ...genre, created, playCount: 0 }
    const list = Array.from({ length: n }, (_, t) => {
      const extra = t === 2 && i % 5 === 0 ? ` (feat. ${circle(ar).name})` : t === n - 1 && i % 7 === 0 ? ' - Remastered 2011' : t === 4 && i % 9 === 0 ? ' (Live)' : ''
      return { id: `${al.id}-s${t}`, title: `${pick(T)} ${pick(T)}${extra}`, album: al.name, albumId: al.id, artist: ar.name, artistId: ar.id, track: t + 1, discNumber: 1, year, duration: 120 + Math.floor(rnd() * 300), coverArt: al.coverArt, suffix: 'flac', bitRate: 1411, replayGain: { trackGain: -4 - (t % 6), trackPeak: 0.98, albumGain: -7.4, albumPeak: 1 } }
    })
    al.duration = list.reduce((s, x) => s + x.duration, 0)
    albums.push(al)
    songs.set(al.id, list)
    byArtist[ai].push(al)
  }
  // Albums the library lost: plays of them stay in the history, unmatched.
  const ghosts = Array.from({ length: 60 }, (_, i) => ({ artist: i % 3 ? `${pick(W1)} ${pick(W2)} ${i}` : artists[i % 40].name, name: `${pick(T)} ${pick(T)} ${i}`, tracks: Array.from({ length: 10 }, () => `${pick(T)} ${pick(W1)}`) }))
  const dict = { artists: new Map(), albums: new Map(), tracks: new Map() }
  const at = (k, v) => dict[k].get(v) ?? (dict[k].set(v, dict[k].size), dict[k].size - 1)
  const rows = []
  const play = (uts, artist, album, track) => uts < now - 30 && rows.push([uts, at('artists', artist), at('albums', album), at('tracks', track)])
  // Taste: Zipf over artists, so ~40 artists hold most plays.
  const favourite = () => artists[Math.floor(rnd() ** 2.5 * artists.length)]
  const albumOf = (ar) => pick(byArtist[+ar.id.slice(2)])
  const local = (d, h) => new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - d, h, Math.floor(rnd() * 60)).getTime() / 1000
  for (let d = 0; d < 3 * 365; d++) {
    if (d > 0 && rnd() < 0.1) continue
    const sessions = 1 + Math.floor(rnd() * 3)
    for (let k = 0; k < sessions; k++) {
      let t = local(d, pick([8, 12, 17, 20, 22, 23]))
      const kind = rnd()
      if (kind < 0.55) {
        // One to three albums in a row, most played through.
        let ar = favourite()
        for (let a = 1 + Math.floor(rnd() * 3); a > 0; a--) {
          const al = albumOf(ar)
          ar = circle(ar)
          const list = songs.get(al.id)
          const stop = rnd() < 0.7 ? list.length : 2 + Math.floor(rnd() * (list.length - 2))
          for (const s of list.slice(0, stop)) play(t, s.artist, s.album, s.title), (t += s.duration + 2)
        }
      } else if (kind < 0.92) {
        // A shuffle over a favourite and its circle.
        const from = favourite()
        for (let n = 15 + Math.floor(rnd() * 25); n > 0; n--) {
          const s = pick(songs.get(albumOf(circle(from)).id))
          play(t, s.artist, s.album, s.title)
          t += s.duration + 2
        }
      } else {
        const g = pick(ghosts)
        for (const track of g.tracks) play(t, g.artist, g.name, track), (t += 200)
      }
    }
  }
  rows.sort((a, b) => b[0] - a[0])
  // Navidrome's own counts: what this history played of each album.
  const albumIndex = new Map(albums.map((a) => [a.name + '\0' + a.artist, a]))
  const names_ = { artists: [...dict.artists.keys()], albums: [...dict.albums.keys()], tracks: [...dict.tracks.keys()] }
  for (const [, ar, al] of rows) { const a = albumIndex.get(names_.albums[al] + '\0' + names_.artists[ar]); if (a) a.playCount++ }
  return { artists, albums, songs, page: { user: 'owner', ...names_, rows } }
}

// What people sent each other: changes to it are kept for the run.
let sends = process.env.EMPTY ? [] : [
  { id: 'x1', who: 'alice', mine: false, albumId: 'al12', artist: '', name: '', note: 'the last two songs. headphones, lights off', at: new Date(Date.now() - 36e5).toISOString() },
  { id: 'x2', who: 'kit', mine: true, albumId: 'al20', artist: '', name: '', at: new Date(Date.now() - 9e7).toISOString(), heard: new Date(Date.now() - 8e7).toISOString(), reply: 'ok this is unreal, how did I miss it' },
  { id: 'x3', who: 'mara', mine: true, albumId: 'al21', artist: '', name: '', at: new Date().toISOString() },
]
const sendPage = () => ({ people: process.env.EMPTY ? [] : ['alice', 'kit', 'mara'], sends: sends.map((x) => (x.name ? x : { ...x, artist: albums.find((a) => a.id === x.albumId)?.artist, name: albums.find((a) => a.id === x.albumId)?.name })) })
function sendCall(method, id, body) {
  if (method === 'POST') sends = [{ id: 'n' + sends.length, who: body.to, mine: true, at: new Date().toISOString(), ...body }, ...sends]
  if (method === 'PUT') sends = sends.map((x) => (x.id === id ? { ...x, ...(body.heard && { heard: new Date().toISOString() }), ...(body.reply && { reply: body.reply }) } : x))
  if (method === 'DELETE') sends = sends.filter((x) => x.id !== id)
  return sendPage()
}

// Notes in the margin: four on every song, two of them close together; home gets three.
const noteOf = (song, at, who, text, i) => ({ id: `${song.id}-${i}`, who, mine: who === 'owner', albumId: song.albumId, artist: song.artist, name: song.album, song: { id: song.id, title: song.title }, at, text, made: new Date(Date.now() - (i + 1) * 5e6).toISOString() })
const noted = new Map()
const notesOf = (id) => {
  const song = allSongs.find((x) => x.id === id)
  if (!noted.has(id)) noted.set(id, process.env.EMPTY || !song ? [] : [noteOf(song, 4, 'alice', 'here it comes', 0), noteOf(song, 11, 'owner', 'the drums, finally', 1), noteOf(song, 60, 'kit', 'I have played this ten seconds more often than any other ten seconds, and I still cannot tell which of the two guitars does it', 2), noteOf(song, 63, 'mara', 'this bass', 3)])
  return noted.get(id)
}
function noteCall(method, id, q, body) {
  if (method === 'POST') {
    noted.set(body.song.id, [...notesOf(body.song.id), { ...body, id: 'n' + Math.random(), who: 'owner', mine: true, made: new Date().toISOString() }].sort((a, b) => a.at - b.at))
    return { notes: notesOf(body.song.id) }
  }
  if (method === 'DELETE') for (const [song, list] of noted) if (list.some((n) => n.id === id)) return noted.set(song, list.filter((n) => n.id !== id)), { notes: noted.get(song) }
  return { notes: q.get('song') ? notesOf(q.get('song')) : process.env.EMPTY ? [] : [allSongs[40], allSongs[90], allSongs[300]].map((x, i) => notesOf(x.id)[[0, 2, 3][i]]) }
}

// Blends: alice's is on, kit asks, mara can be asked.
let blends = process.env.EMPTY ? [] : [{ who: 'alice', state: 'on', at: new Date().toISOString() }, { who: 'kit', state: 'asks', at: new Date().toISOString() }]
const digestOf = (skip) => allSongs.filter((_, i) => (i * 7919 + skip * 31) % 100 < 14).map((s, i) => [s.artist, s.album, s.title, 1 + ((i * 13 + skip) % 17)]).sort((a, b) => b[3] - a[3])
function blendCall(method, path, q, body) {
  if (path === 'blend') return { mine: digestOf(1), theirs: digestOf(2) }
  if (method === 'POST') blends = blends.some((b) => b.who === body.with) ? blends.map((b) => (b.who === body.with ? { ...b, state: 'on' } : b)) : [...blends, { who: body.with, state: 'asked', at: new Date().toISOString() }]
  if (method === 'DELETE') blends = blends.filter((b) => b.who !== q.get('with'))
  return { blends, people: sendPage().people }
}

function niche(path, q = new URLSearchParams()) {
  if (path === 'listened' || path === 'picks' || path === 'ratings') return { version: 1, albums: path === 'ratings' ? { al1: { rating: 4.5, artist: 'x', name: 'y', at: '2025-01-01' }, al20: { rating: 5, artist: 'x', name: 'y', at: '2025-01-01' } } : path === 'picks' && !process.env.EMPTY ? { al3: { at: daysAgo(40), artist: 'x', name: 'y' }, al22: { at: daysAgo(10), artist: 'x', name: 'y' }, al27: { at: daysAgo(70), artist: 'x', name: 'y' } } : {} }
  // Only the rows from `since` on, as the sidecar answers (dictionaries whole: the client re-indexes them).
  if (path.startsWith('plays') || path.startsWith('admin/plays')) return { ...playPage, rows: playPage.rows.filter(([uts]) => uts >= +(q.get('since') ?? 0)) }
  if (path === 'placeholders') return { covers: process.env.PLACEHOLDERS ? Object.fromEntries(albums.map((a) => [a.id, PINK])) : {} }
  // Every wishlist call, reads and writes, answers with the whole list.
  if (path.startsWith('wishlist') || path.startsWith('admin/wishlist')) return { wishes: WISHES }
  if (path === 'health') return { status: 'ok' }
  if (path === 'admin/listeners') return { users: [{ user: 'owner', plays: playPage.rows.length, lastUts: now }, { user: 'alice', plays: 1820, lastUts: now - 60 }, { user: 'kit', plays: 940, lastUts: now - 99999 }, { user: 'mara', plays: 0, lastUts: 0 }] }
  if (path === 'admin/status') return { at: new Date().toISOString(), sidecar: { uptime: 1000, node: 'v22', rss: 1e8, heapUsed: 5e7, heapTotal: 8e7, loopP50: 1, loopP99: 4 }, requests: { perMinute: 12, total: 9000, routes: [{ route: '/rest/getCoverArt', count: 400, p50: 12, p95: 80, errors4xx: 2, errors5xx: 0 }, { route: '/niche/stream', count: 40, p50: 30, p95: 90, errors4xx: 0, errors5xx: 1 }] }, users: [{ user: 'owner', requests: 300, lastSeen: new Date().toISOString() }, { user: 'alice', requests: 40, lastSeen: new Date(Date.now() - 6e4).toISOString() }, { user: 'kit', requests: 0, lastSeen: new Date(Date.now() - 9e7).toISOString() }], host: { load: [0.1, 0.2, 0.3], cpus: 2, uptime: 99999, cpu: { busy: 10, iowait: 1, steal: 0 }, io: { read: 1000, write: 2000 }, memory: { total: 8e9, available: 4e9, swapTotal: 0, swapFree: 0 }, temps: [{ name: 'package', celsius: 51 }, { name: 'nvme', celsius: 42 }], disk: { ok: true, value: { free: 1e10, total: 5e10 } } }, navidrome: { ok: true, value: { ms: 12, version: '0.58' } }, metrics: { ok: true, value: { 'db.album': 400, 'db.artist': 180, process_resident_memory_bytes: 9e7, go_goroutines: 40 } }, scan: { ok: true, value: { scanning: false, count: 5000, folderCount: 400, lastScan: new Date().toISOString() } }, storage: { images: { ok: true, value: { bytes: 1e8, files: 300, limit: 1e9 } }, files: { ok: true, value: { 'ratings.json': 1000, 'plays/': 2.1e6, 'placeholders.json': 41e3, 'wishlist.json': 3e3 } } } }
  if (path === 'admin/history') return { samples: Array.from({ length: 60 }, (_, i) => ({ at: Date.now() - (60 - i) * 6e4, rss: 1e8 + 4e6 * Math.sin(i / 5), loopP99: 3 + (i % 7) / 3, load1: 0.2 + 0.1 * Math.sin(i / 4), pingMs: 10 + (i * 7) % 9, rpm: 12 + 8 * Math.abs(Math.sin(i / 6)), cpu: 8 + (i * 13) % 11, memUsed: 3.8e9 + 2e8 * Math.sin(i / 9), temp: 48 + 3 * Math.sin(i / 8) })) }
  return {}
}

// --- browser
const W = +(process.env.W ?? 390), H = +(process.env.H ?? 844)
const reduced = process.env.REDUCED ? { reducedMotion: 'reduce' } : {}
const browser = process.env.WEBKIT ? await webkit.launch({ headless: !process.env.HEADED }) : await chromium.launch({ headless: !process.env.HEADED, executablePath: process.env.CHROME || undefined, args: ['--autoplay-policy=no-user-gesture-required'], ignoreDefaultArgs: process.env.SCROLLBARS ? ['--hide-scrollbars'] : [] })
const ctx = await browser.newContext(process.env.DESKTOP
  ? { viewport: { width: W, height: H }, deviceScaleFactor: 2, serviceWorkers: 'block', ...reduced }
  : { ...devices['iPhone 13'], viewport: { width: W, height: H }, serviceWorkers: 'block', defaultBrowserType: undefined, ...reduced })
await ctx.addInitScript((user) => {
  // A machine without a network would show the offline line on every page.
  Object.defineProperty(Navigator.prototype, 'onLine', { get: () => !window.__offline })
  if (!sessionStorage.getItem('niche.session')) sessionStorage.setItem('niche.session', JSON.stringify({ username: user, salt: 'aa', token: 'bb' }))
  // @cold: a first visit. Queued before the app's first open, so it finds an empty database.
  if (sessionStorage.getItem('harness.cold')) {
    sessionStorage.removeItem('harness.cold')
    indexedDB.deleteDatabase('niche')
    localStorage.clear()
  }
  // @perf: long tasks since the document started, and the first frame that shows content.
  const w = window
  w.__lt = []
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__lt.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true })
  } catch {}
  // Content: an open dialog with a list in it, else main with a heading, no spinner, and not the view that was there before.
  w.__watch = (t0, old) => {
    w.__fc = null
    const ready = () => {
      const d = document.querySelector('dialog[open]')
      if (d) return !!d.querySelector('li, [role=option]')
      const m = document.querySelector('main')
      return !!m && m.lastElementChild !== old && !!m.querySelector('h1, h2') && !m.querySelector('[aria-label="Loading"]')
    }
    const tick = () => (ready() ? (w.__fc = performance.now() - t0) : requestAnimationFrame(tick))
    requestAnimationFrame(tick)
  }
  w.__watch(0, null)
}, process.env.USER_ ?? 'owner')
// Routes match last-registered first: this catch-all only sees what the two mocks below don't take.
await ctx.route('**/*', (r) => (['localhost', '127.0.0.1', '[::1]'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort()))
await ctx.route((u) => u.pathname.startsWith('/rest/'), async (r) => {
  const u = new URL(r.request().url())
  const ep = u.pathname.split('/').pop().replace(/\.view$/, '')
  if (SLOW && (ep === 'getArtist' || ep === 'getArtistInfo2' || (ep === 'getCoverArt' && u.searchParams.get('id')?.startsWith('ar-')))) await sleep(SLOW)
  if (ep === 'getCoverArt') return r.fulfill({ body: png(u.searchParams.get('id') ?? ''), contentType: 'image/png' })
  if (ep === 'stream') return serveWav(r)
  return r.fulfill({ json: rest(ep, u.searchParams) })
})
await ctx.route((u) => u.pathname.startsWith('/niche/'), async (r) => {
  const u = new URL(r.request().url())
  const p = u.pathname.replace(/^\/niche\//, '')
  if (p.startsWith('stream')) return serveWav(r)
  // Two harnesses and a real sidecar listen together: SIDECAR=http://localhost:3100 USER_=alice.
  if (process.env.SIDECAR && /^(rooms?|sends|notes|handoff|later|blends?)(\/|$)/.test(p)) {
    const x = await fetch(process.env.SIDECAR + u.pathname + u.search, { method: r.request().method(), headers: { 'content-type': 'application/json' }, body: r.request().postData() ?? undefined })
    return r.fulfill({ status: x.status, json: await x.json() })
  }
  if (/^sends(\/|$)/.test(p)) return r.fulfill({ json: sendCall(r.request().method(), p.split('/')[1], r.request().postDataJSON()) })
  // HANDOFF=1: a phone is playing this queue, a minute in.
  if (p === 'guess') {
    if (r.request().method() === 'PUT') (GUESS[r.request().postDataJSON().day] ??= []).push({ who: 'owner', ...r.request().postDataJSON() })
    return r.fulfill({ json: { days: GUESS } })
  }
  if (p === 'later') return r.fulfill({ json: { version: 1, albums: LATER } })
  if (p.startsWith('later/')) {
    const id = p.split('/')[1]
    if (r.request().method() === 'DELETE') delete LATER[id]
    else LATER[id] = { ...r.request().postDataJSON(), at: new Date().toISOString() }
    return r.fulfill({ json: LATER[id] ?? {} })
  }
  if (p === 'handoff') return r.fulfill({ json: r.request().method() === 'GET' && process.env.HANDOFF ? { last: { device: 'phone-0000', name: 'iphone', songs: allSongs.slice(100, 140).map((x) => x.id), index: 3, position: 62, playing: true, age: 4 } } : {} })
  if (/^notes(\/|$)/.test(p)) return r.fulfill({ json: noteCall(r.request().method(), p.split('/')[1], u.searchParams, r.request().postDataJSON()) })
  if (/^blends?$/.test(p)) return r.fulfill({ json: blendCall(r.request().method(), p, u.searchParams, r.request().postDataJSON()) })
  if (p === 'rooms') return r.fulfill({ json: { rooms: [] } })
  return r.fulfill({ json: niche(p, u.searchParams) })
})
const page = await ctx.newPage()
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()))
const cdp = process.env.DESKTOP ? null : await ctx.newCDPSession(page)
// CPU=4: a mid-range phone. Set again after each load, in case a navigation drops it.
const CPU = +(process.env.CPU ?? 1)
const PROFILE = process.env.PROFILE
const emu = cdp ?? (CPU > 1 || PROFILE ? await ctx.newCDPSession(page) : null)
const throttle = () => CPU > 1 && emu.send('Emulation.setCPUThrottlingRate', { rate: CPU })
await throttle()
const KEYWAIT = +(process.env.KEYWAIT ?? 250)
let full = false
let n = 0
const shot = (name) => page.screenshot({ path: `${out}/${String(n++).padStart(2, '0')}-${name}.png`, fullPage: full })
const fail = (what) => (e) => console.log(what, 'fail', e.message.split('\n')[0])
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] })

// A drag from the element's centre over ms: touch through CDP, or the mouse on DESKTOP.
async function swipe(sel, dx, dy, ms, hold) {
  const b = await page.locator(sel).first().boundingBox()
  if (!b) return console.log('swipe: no', sel)
  const x0 = b.x + b.width / 2, y0 = b.y + Math.min(b.height / 2, 150)
  const steps = Math.max(4, Math.round(ms / 16))
  if (cdp) await touch('touchStart', x0, y0)
  else { await page.mouse.move(x0, y0); await page.mouse.down() }
  for (let i = 1; i <= steps; i++) {
    await page.waitForTimeout(ms / steps)
    const x = x0 + (dx * i) / steps, y = y0 + (dy * i) / steps
    if (cdp) await touch('touchMove', x, y)
    else await page.mouse.move(x, y)
  }
  if (hold) await shot('hold')
  if (cdp) await touch('touchEnd')
  else await page.mouse.up()
}

// @perf:<label> measures the step after it: long tasks (and total blocking time, the sum of each one's time
// over 50 ms) from the step's start until a second passes without one (at most 20 s), and the time to the
// first frame with content. A step that loads the page (@reload, @cold) counts from the navigation's start.
const perf = []
async function perfStart(step) {
  if (PROFILE) await emu.send('Profiler.enable').then(() => emu.send('Profiler.start'))
  if (step === '@reload' || step === '@cold') return 0
  return page.evaluate(() => {
    window.__lt = []
    const t0 = performance.now()
    window.__watch(t0, document.querySelector('main')?.lastElementChild ?? null)
    return t0
  })
}
async function perfEnd(label, t0) {
  const start = Date.now()
  let r
  for (;;) {
    r = await page.evaluate(() => ({ lt: window.__lt, fc: window.__fc, at: performance.now() }))
    const lastEnd = Math.max(t0, ...r.lt.map(([s, d]) => s + d))
    if ((r.at - lastEnd > 1000 && r.fc !== null) || Date.now() - start > 20000) break
    await page.waitForTimeout(250)
  }
  if (PROFILE) fs.writeFileSync(`${out}/${label.replace(/\W/g, '_')}.cpuprofile`, JSON.stringify((await emu.send('Profiler.stop')).profile))
  const ds = r.lt.filter(([s]) => s >= t0).map(([, d]) => d)
  const row = { label, longest: Math.round(Math.max(0, ...ds)), tbt: Math.round(ds.reduce((a, d) => a + Math.max(0, d - 50), 0)), tasks: ds.length, firstContent: r.fc === null ? null : Math.round(r.fc) }
  perf.push(row)
  console.log(`perf ${label}: longest ${row.longest} ms, TBT ${row.tbt} ms, ${row.tasks} long tasks, first content ${row.firstContent ?? '–'} ms`)
}

await page.goto(BASE + '/#/' + (process.env.START ?? 'albums'))
await page.waitForTimeout(1500)
let perfLabel = null
for (const step of routes) {
  if (step.startsWith('@perf:')) { perfLabel = step.slice(6); continue }
  const label = perfLabel
  perfLabel = null
  const t0 = label && await perfStart(step)
  await runStep(step, !!label)
  if (label) await perfEnd(label, t0)
}
if (perf.length) {
  console.table(perf)
  fs.writeFileSync(`${out}/perf.json`, JSON.stringify(perf, null, 2))
}
if (process.env.HEADED) await page.waitForEvent('close', { timeout: 0 })
await browser.close()

async function runStep(step, measured) {
  const arg = step.slice(step.indexOf(':') + 1)
  if (step === '@full') { full = !full; return }
  if (step === '@reload' || step === '@cold') {
    if (step === '@cold') await page.evaluate(() => sessionStorage.setItem('harness.cold', '1'))
    await page.reload(); await throttle(); await page.waitForTimeout(1500); return
  }
  if (step.startsWith('@shot:')) { await shot(arg); return }
  if (step.startsWith('@wait:')) { await page.waitForTimeout(+arg); return }
  if (step.startsWith('@vp:')) { const [w, h] = arg.split('x'); await page.setViewportSize({ width: +w, height: +h }); await page.waitForTimeout(400); return }
  if (step.startsWith('@js:')) { console.log('js>', JSON.stringify(await page.evaluate(arg))); return }
  if (step.startsWith('@jsfile:')) { console.log('js>', JSON.stringify(await page.evaluate(fs.readFileSync(arg, 'utf8')))); return }
  if (step.startsWith('@download:')) {
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.locator(arg).first().click({ timeout: 5000 })]).catch((e) => (fail('download')(e), []))
    if (d) { await d.saveAs(`${out}/${d.suggestedFilename()}`); console.log('download>', d.suggestedFilename()) }
    return
  }
  if (step.startsWith('@click:')) { await page.locator(arg).first().click({ timeout: 5000 }).catch(fail('click')); await page.waitForTimeout(600); return }
  if (step.startsWith('@rclick:') || step.startsWith('@srclick:')) {
    await page.locator(arg).first().click({ button: 'right', modifiers: step.startsWith('@s') ? ['Shift'] : [], timeout: 5000 }).catch(fail('rclick'))
    await page.waitForTimeout(500); return
  }
  if (step.startsWith('@hover:')) { await page.locator(arg).first().hover({ timeout: 5000 }).catch(fail('hover')); await page.waitForTimeout(400); return }
  if (step.startsWith('@move:')) { const [x, y] = arg.split(',').map(Number); await page.mouse.move(x, y, { steps: 4 }); await page.waitForTimeout(400); return }
  if (step.startsWith('@tap:')) { await page.locator(arg).first().tap({ timeout: 5000 }).catch(fail('tap')); await page.waitForTimeout(600); return }
  if (step.startsWith('@tapxy:')) { const [x, y] = arg.split(',').map(Number); await page.touchscreen.tap(x, y); await page.waitForTimeout(KEYWAIT); return }
  if (step.startsWith('@type:')) { await page.keyboard.type(arg); await page.waitForTimeout(800); return }
  if (step.startsWith('@key:')) { await page.keyboard.press(arg); await page.waitForTimeout(KEYWAIT); return }
  if (step.startsWith('@press:')) {
    const f = arg.split(':'); const ms = +f.pop()
    const b = await page.locator(f.join(':')).first().boundingBox()
    if (!b) { console.log('press: no', f.join(':')); return }
    const x = b.x + b.width / 2, y = b.y + b.height / 3
    if (cdp) { await touch('touchStart', x, y); await page.waitForTimeout(ms); await touch('touchEnd') }
    else { await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up() }
    await page.waitForTimeout(500); return
  }
  if (step.startsWith('@swipe:') || step.startsWith('@swipehold:')) {
    const f = arg.split(':')
    const ms = +f.pop(), dy = +f.pop(), dx = +f.pop()
    await swipe(f.join(':'), dx, dy, ms, step.startsWith('@swipehold:'))
    await page.waitForTimeout(700); return
  }
  if (step.startsWith('@drag:')) {
    const [from, to] = arg.split('|')
    const a = await page.locator(from).first().boundingBox(), b = await page.locator(to).first().boundingBox()
    if (!a || !b) { console.log('drag: no', !a ? from : to); return }
    const x = a.x + a.width / 2, y0 = a.y + a.height / 2, y1 = b.y + b.height / 2
    await page.mouse.move(x, y0); await page.mouse.down()
    for (let k = 1; k <= 12; k++) { await page.mouse.move(x, y0 + ((y1 - y0) * k) / 12); await page.waitForTimeout(30) }
    if (process.env.DRAGSHOT) { await page.waitForTimeout(300); await page.screenshot({ path: `${out}/drag-mid.png` }) }
    await page.mouse.up(); await page.waitForTimeout(600); return
  }
  if (step.startsWith('@aria:')) { console.log(await page.locator(arg || 'body').first().ariaSnapshot().catch((e) => e.message.split('\n')[0])); return }
  if (step === '@unnamed') {
    const ax = await ctx.newCDPSession(page)
    const { nodes } = await ax.send('Accessibility.getFullAXTree')
    const roles = ['button', 'link', 'checkbox', 'radio', 'slider', 'textbox', 'searchbox', 'combobox', 'tab', 'menuitem', 'switch', 'option', 'spinbutton', 'listbox', 'dialog', 'img', 'image']
    const bad = nodes.filter((x) => !x.ignored && roles.includes(x.role?.value) && !x.name?.value?.trim())
    for (const x of bad) {
      const { node } = await ax.send('DOM.describeNode', { backendNodeId: x.backendDOMNodeId }).catch(() => ({ node: {} }))
      console.log('unnamed', x.role.value, node.nodeName, (node.attributes ?? []).join(' ').slice(0, 120))
    }
    console.log('unnamed total', bad.length, 'of', nodes.filter((x) => !x.ignored && roles.includes(x.role?.value)).length)
    await ax.detach(); return
  }
  if (step.startsWith('@tabs:')) {
    for (let k = 0; k < +arg; k++) {
      await page.keyboard.press('Tab')
      await page.waitForTimeout(60)
      console.log('tab', k + 1, await page.evaluate(() => {
        const e = document.activeElement
        if (!e || e === document.body) return 'body'
        const cs = getComputedStyle(e)
        const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 ? 'ring' : cs.boxShadow !== 'none' ? 'shadow' : 'NO-RING'
        const name = (e.getAttribute('aria-label') || e.textContent || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 50)
        const r = e.getBoundingClientRect()
        return `${e.tagName.toLowerCase()}${e.className ? '.' + String(e.className).split(' ')[0].slice(0, 24) : ''} "${name}" ${ring}${r.width ? '' : ' INVISIBLE'}${r.bottom < 0 || r.top > innerHeight ? ' offscreen' : ''}`
      }))
    }
    return
  }
  if (step.startsWith('@')) { console.log('unknown step', step); return }
  await page.goto(BASE + '/#/' + step)
  // Measured: the overflow scan and the screenshot would count as the page's long tasks.
  if (measured) return
  await page.waitForTimeout(1200)
  const ov = await page.evaluate(() => {
    const w = document.documentElement.clientWidth
    const bad = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 }).slice(0, 8).map((e) => `${e.tagName}.${e.className}`.slice(0, 80) + ' r=' + Math.round(e.getBoundingClientRect().right))
    return { scrollW: document.documentElement.scrollWidth, w, bad }
  })
  console.log(step, JSON.stringify(ov))
  await shot(step.replace(/\W/g, '_'))
}
