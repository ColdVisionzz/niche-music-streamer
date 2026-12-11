// UI harness: runs the app in headless Chromium against a fake Navidrome (/rest) and sidecar (/niche),
// for screenshots and checks without a backend. Nothing leaves the machine: /rest and /niche are answered
// by route mocks, other localhost requests (vite) pass, everything else is aborted.
//
// usage:
//   cd frontend && npx vite --port 5190 &
//   BASE=http://localhost:5190 node scripts/ui-harness.mjs /tmp/out home albums album/al1 "@click:button:has-text('play')" now
// Prints each route's horizontal overflow, PAGEERROR / CONSOLE errors, and writes numbered PNGs to the out dir.
// Playwright is not a dependency: `npx -y playwright@latest install chromium`, then point PLAYWRIGHT_DIR at the
// node_modules that holds it (e.g. ~/.npm/_npx/<hash>/node_modules) if `import('playwright')` can't find it.
//
// env:
//   BASE            dev server to drive (default http://localhost:5173)
//   PLAYWRIGHT_DIR  node_modules dir to load playwright from when it isn't resolvable from here
//   CHROME          browser executable (default: playwright's own chromium)
//   DESKTOP=1       mouse, no touch, 2x scale; otherwise an iPhone 13 (touch, CDP gestures)
//   W, H            viewport (default 390x844)
//   START           route loaded before the steps (default albums)
//   REDUCED=1       prefers-reduced-motion: reduce
//   ADMIN=0         signed-in user is not an admin
//   NOW=0|1|2       friends in getNowPlaying: none, one with two players, two (default 2)
//   STARRED         comma-separated starred song ids (default al1-s2,al5-s0); stars persist across @reload
//   FAILSTAR=1      star/unstar answer with a Subsonic error
//   EMPTY=1         no plays and no picks
//   SPARSE=1        drop the dense day-by-day last year from the history
//   SLOW=ms         delay getArtist, getArtistInfo2 and artist covers
//   KEYWAIT=ms      wait after @key and @tapxy (default 250)
//   DRAGSHOT=1      @drag also shoots drag-mid.png mid-drag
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
const { chromium, devices } = pw.chromium ? pw : pw.default

const BASE = process.env.BASE ?? 'http://localhost:5173'
const out = process.argv[2] ?? 'out'
const routes = process.argv.slice(3)
fs.mkdirSync(out, { recursive: true })

// --- fake library: 13 artists, 49 albums (al36..al48 never played), 12 songs each
const words = ['Blue', 'Night', 'Glass', 'Static', 'Ocean', 'Velvet', 'Iron', 'Paper', 'Silent', 'Golden', 'Hollow', 'Electric']
const artists = Array.from({ length: 12 }, (_, i) => ({ id: 'ar' + i, name: `${words[i]} ${['Band', 'Collective', 'Orchestra'][i % 3]}`, albumCount: 4 }))
// Varied genres: some multi-genre (OpenSubsonic genres[] and a ';' string), some empty, one odd casing.
const G = ['Shoegaze', 'Hip-Hop', 'Electronic', 'Rock', 'Jazz', 'Ambient', 'Shoegaze', 'Electronic', 'Rock', 'Shoegaze', 'Jazz', 'Rock', 'Krautrock', 'Post-Punk', 'Folk', 'Dub', 'Trip-Hop', 'IDM', 'Noise', 'Soul']
const genreOf = (i) => i % 11 === 5 ? {} : i % 9 === 4 ? { genre: 'Shoegaze', genres: [{ name: 'Shoegaze' }, { name: 'Dream Pop' }] } : i % 13 === 7 ? { genre: 'electronic; Ambient' } : { genre: G[i % G.length] }
const albums = Array.from({ length: 48 }, (_, i) => {
  const ar = artists[i % 12]
  return { id: 'al' + i, name: `${words[(i * 5) % 12]} ${words[(i * 7 + 3 + Math.floor(i / 12)) % 12]}${i % 4 === 0 ? ' and the Very Long Album Title That Wraps' : ''}`, artist: ar.name, artistId: ar.id, coverArt: 'al' + i, songCount: 10, duration: 2400, year: 1970 + i, ...genreOf(i), created: i >= 30 && i < 36 ? new Date(Date.now() - (i - 29) * 2 * 86400e3).toISOString() : '2025-01-01T00:00:00Z', playCount: i >= 30 ? 0 : i }
})
// An artist with a single album.
artists.push({ id: 'ar12', name: 'Lone Drone', albumCount: 1 })
albums.push({ id: 'al48', name: 'Only One', artist: 'Lone Drone', artistId: 'ar12', coverArt: 'al48', songCount: 10, duration: 2400, genre: 'Noise', created: '2025-01-01T00:00:00Z', playCount: 0 })
const songsOf = (al) => Array.from({ length: 12 }, (_, t) => ({ id: `${al.id}-s${t}`, title: ['Arcade', 'Lowlight', 'Morning Static', 'Hum', 'Zero Weather', 'Kite', 'Undertow', 'Fever Dream', 'Cold Open', 'Paper Moon', 'Exit Signs', 'Velvet Hour'][(t * 5 + +al.id.slice(2)) % 12] + (t === 3 ? ' (extended mix featuring someone with a long name)' : ''), album: al.name, albumId: al.id, artist: al.artist, artistId: al.artistId, track: t + 1, discNumber: 1, year: al.year, duration: 180 + t * 13, coverArt: al.coverArt, suffix: 'flac', bitRate: 1411 }))
const allSongs = albums.flatMap(songsOf)

// A 64 px diagonal gradient per id, so covers differ and the theme has colour to pick.
function png(id) {
  const n = parseInt(id.replace(/\D/g, '') || '0')
  const r = (n * 67) % 256, g = (n * 131) % 256, b = (n * 199) % 256
  const w = 64
  const raw = Buffer.alloc((w * 3 + 1) * w)
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3
    const k = (x + y) / (2 * w)
    raw[o] = r * (1 - k) + 255 * k * 0.3; raw[o + 1] = g; raw[o + 2] = b * k + 40
  }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
// Four minutes of silence, 8 kHz mono.
function wav(sec = 240) {
  const rate = 8000, n = rate * sec, b = Buffer.alloc(44 + n)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44)
  return b
}
const WAV = wav()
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
      const friends = [at(4, 3, 'alice', 0, 2), at(4, 1, 'alice', 6, 3), at(9, 0, 'a_member_with_a_long_username', 3, 4)]
      return ok({ nowPlaying: { entry: [at(0, 0, 'owner', 0, 1), ...friends.slice(0, n === 0 ? 0 : n === 1 ? 2 : 3)] } })
    }
    case 'getUser': return ok({ user: { username: 'owner', adminRole: ADMIN } })
    case 'getAlbumList2': return ok({ albumList2: { album: +q.get('offset') > 0 ? [] : albums } })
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
      return ok({ searchResult3: { artist: artists.filter((a) => m(a.name)), album: albums.filter((a) => m(a.name)).slice(0, 12), song: allSongs.filter((x) => m(x.title + x.album)).slice(0, 30) } })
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
const playPage = { user: 'owner', artists: artists.map((a) => a.name), albums: albums.map((a) => a.name), tracks: allSongs.map((s) => s.title), rows: rowsOf() }

function niche(path) {
  if (path === 'listened' || path === 'picks' || path === 'ratings') return { version: 1, albums: path === 'ratings' ? { al1: { rating: 4.5, artist: 'x', name: 'y', at: '2025-01-01' }, al20: { rating: 5, artist: 'x', name: 'y', at: '2025-01-01' } } : path === 'picks' && !process.env.EMPTY ? { al3: { at: daysAgo(40), artist: 'x', name: 'y' }, al22: { at: daysAgo(10), artist: 'x', name: 'y' }, al27: { at: daysAgo(70), artist: 'x', name: 'y' } } : {} }
  if (path.startsWith('plays') || path.startsWith('admin/plays')) return playPage
  if (path === 'placeholders') return { covers: {} }
  // Every wishlist call, reads and writes, answers with the whole list.
  if (path.startsWith('wishlist') || path.startsWith('admin/wishlist')) return { wishes: WISHES }
  if (path === 'health') return { status: 'ok' }
  if (path === 'admin/listeners') return { users: [{ user: 'owner', plays: playPage.rows.length, lastUts: now }, { user: 'alice', plays: 20, lastUts: now - 9999 }] }
  if (path === 'admin/status') return { at: new Date().toISOString(), sidecar: { uptime: 1000, node: 'v22', rss: 1e8, heapUsed: 5e7, heapTotal: 8e7, loopP50: 1, loopP99: 4 }, requests: { perMinute: 12, total: 9000, routes: [{ route: '/rest/getCoverArt', count: 400, p50: 12, p95: 80, p99: 200, errors: 0 }, { route: '/niche/stream', count: 40, p50: 30, p95: 90, p99: 300, errors: 1 }] }, users: [{ user: 'owner', requests: 300, lastSeen: new Date().toISOString() }], host: { load: [0.1, 0.2, 0.3], cpus: 2, uptime: 99999, cpu: { busy: 10, iowait: 1, steal: 0 }, io: { read: 1000, write: 2000 }, memory: { total: 8e9, available: 4e9, swapTotal: 0, swapFree: 0 }, temps: [], disk: { ok: true, value: { free: 1e10, total: 5e10 } } }, navidrome: { ok: true, value: { ms: 12, version: '0.58' } }, metrics: { ok: true, value: {} }, scan: { ok: true, value: { scanning: false, count: 5000, folderCount: 400, lastScan: new Date().toISOString() } }, storage: { images: { ok: true, value: { bytes: 1e8, files: 300, limit: null } }, files: { ok: true, value: { 'ratings.json': 1000 } } } }
  if (path === 'admin/history') return { samples: [] }
  return {}
}

// --- browser
const W = +(process.env.W ?? 390), H = +(process.env.H ?? 844)
const reduced = process.env.REDUCED ? { reducedMotion: 'reduce' } : {}
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--autoplay-policy=no-user-gesture-required'] })
const ctx = await browser.newContext(process.env.DESKTOP
  ? { viewport: { width: W, height: H }, deviceScaleFactor: 2, serviceWorkers: 'block', ...reduced }
  : { ...devices['iPhone 13'], viewport: { width: W, height: H }, serviceWorkers: 'block', defaultBrowserType: undefined, ...reduced })
await ctx.addInitScript(() => {
  if (!sessionStorage.getItem('niche.session')) sessionStorage.setItem('niche.session', JSON.stringify({ username: 'owner', salt: 'aa', token: 'bb' }))
})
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
await ctx.route((u) => u.pathname.startsWith('/niche/'), (r) => {
  const p = new URL(r.request().url()).pathname.replace(/^\/niche\//, '')
  if (p.startsWith('stream')) return serveWav(r)
  return r.fulfill({ json: niche(p) })
})
const page = await ctx.newPage()
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()))
const cdp = process.env.DESKTOP ? null : await ctx.newCDPSession(page)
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

await page.goto(BASE + '/#/' + (process.env.START ?? 'albums'))
await page.waitForTimeout(1500)
for (const step of routes) {
  const arg = step.slice(step.indexOf(':') + 1)
  if (step === '@full') { full = !full; continue }
  if (step === '@reload') { await page.reload(); await page.waitForTimeout(1500); continue }
  if (step.startsWith('@shot:')) { await shot(arg); continue }
  if (step.startsWith('@wait:')) { await page.waitForTimeout(+arg); continue }
  if (step.startsWith('@vp:')) { const [w, h] = arg.split('x'); await page.setViewportSize({ width: +w, height: +h }); await page.waitForTimeout(400); continue }
  if (step.startsWith('@js:')) { console.log('js>', JSON.stringify(await page.evaluate(arg))); continue }
  if (step.startsWith('@jsfile:')) { console.log('js>', JSON.stringify(await page.evaluate(fs.readFileSync(arg, 'utf8')))); continue }
  if (step.startsWith('@download:')) {
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.locator(arg).first().click({ timeout: 5000 })]).catch((e) => (fail('download')(e), []))
    if (d) { await d.saveAs(`${out}/${d.suggestedFilename()}`); console.log('download>', d.suggestedFilename()) }
    continue
  }
  if (step.startsWith('@click:')) { await page.locator(arg).first().click({ timeout: 5000 }).catch(fail('click')); await page.waitForTimeout(600); continue }
  if (step.startsWith('@rclick:') || step.startsWith('@srclick:')) {
    await page.locator(arg).first().click({ button: 'right', modifiers: step.startsWith('@s') ? ['Shift'] : [], timeout: 5000 }).catch(fail('rclick'))
    await page.waitForTimeout(500); continue
  }
  if (step.startsWith('@hover:')) { await page.locator(arg).first().hover({ timeout: 5000 }).catch(fail('hover')); await page.waitForTimeout(400); continue }
  if (step.startsWith('@tap:')) { await page.locator(arg).first().tap({ timeout: 5000 }).catch(fail('tap')); await page.waitForTimeout(600); continue }
  if (step.startsWith('@tapxy:')) { const [x, y] = arg.split(',').map(Number); await page.touchscreen.tap(x, y); await page.waitForTimeout(KEYWAIT); continue }
  if (step.startsWith('@type:')) { await page.keyboard.type(arg); await page.waitForTimeout(800); continue }
  if (step.startsWith('@key:')) { await page.keyboard.press(arg); await page.waitForTimeout(KEYWAIT); continue }
  if (step.startsWith('@press:')) {
    const f = arg.split(':'); const ms = +f.pop()
    const b = await page.locator(f.join(':')).first().boundingBox()
    if (!b) { console.log('press: no', f.join(':')); continue }
    const x = b.x + b.width / 2, y = b.y + b.height / 3
    if (cdp) { await touch('touchStart', x, y); await page.waitForTimeout(ms); await touch('touchEnd') }
    else { await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up() }
    await page.waitForTimeout(500); continue
  }
  if (step.startsWith('@swipe:') || step.startsWith('@swipehold:')) {
    const f = arg.split(':')
    const ms = +f.pop(), dy = +f.pop(), dx = +f.pop()
    await swipe(f.join(':'), dx, dy, ms, step.startsWith('@swipehold:'))
    await page.waitForTimeout(700); continue
  }
  if (step.startsWith('@drag:')) {
    const [from, to] = arg.split('|')
    const a = await page.locator(from).first().boundingBox(), b = await page.locator(to).first().boundingBox()
    if (!a || !b) { console.log('drag: no', !a ? from : to); continue }
    const x = a.x + a.width / 2, y0 = a.y + a.height / 2, y1 = b.y + b.height / 2
    await page.mouse.move(x, y0); await page.mouse.down()
    for (let k = 1; k <= 12; k++) { await page.mouse.move(x, y0 + ((y1 - y0) * k) / 12); await page.waitForTimeout(30) }
    if (process.env.DRAGSHOT) { await page.waitForTimeout(300); await page.screenshot({ path: `${out}/drag-mid.png` }) }
    await page.mouse.up(); await page.waitForTimeout(600); continue
  }
  if (step.startsWith('@aria:')) { console.log(await page.locator(arg || 'body').first().ariaSnapshot().catch((e) => e.message.split('\n')[0])); continue }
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
    await ax.detach(); continue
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
    continue
  }
  if (step.startsWith('@')) { console.log('unknown step', step); continue }
  await page.goto(BASE + '/#/' + step)
  await page.waitForTimeout(1200)
  const ov = await page.evaluate(() => {
    const w = document.documentElement.clientWidth
    const bad = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 }).slice(0, 8).map((e) => `${e.tagName}.${e.className}`.slice(0, 80) + ' r=' + Math.round(e.getBoundingClientRect().right))
    return { scrollW: document.documentElement.scrollWidth, w, bad }
  })
  console.log(step, JSON.stringify(ov))
  await shot(step.replace(/\W/g, '_'))
}
await browser.close()
