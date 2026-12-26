// niche sidecar: storage for the app, including every user's play history. Caddy
// proxies /niche/* here. Nothing here reads the library: matching happens in the browser. It also relays audio
// through Navidrome's own stream endpoint, without the ID3 tag (stream.ts).
import { copyFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { albumId, applyRating, emptyAlbumFile, HttpError, rating, ratingBatch, rekey, snapshot, type AlbumFile, type Snapshot } from './albums.ts'
import { createAccounts } from './accounts.ts'
import { createAdmin } from './admin.ts'
import { makeAuth, needsAdmin } from './auth.ts'
import { askBlend, blendsOf, digest, emptyBlendFile, endBlend, forgetBlends, needBlend, type BlendFile } from './blends.ts'
import { parseSize } from './perf.ts'
import { BATCH, coverIds, emptyPlaceholders, fetchPlaceholder, merge, PX, type PlaceholderFile } from './placeholders.ts'
import { createRooms } from './rooms.ts'
import { JsonFile } from './store.ts'
import { encodeSince, importRows, playRow, Plays } from './plays.ts'
import { emptyGuessFile, forgetGuess, guessResult, putGuess, type GuessFile } from './guess.ts'
import { emptyHandoffFile, forgetHandoff, handoffOf, report as handoffReport, store as storeHandoff, type HandoffFile } from './handoff.ts'
import { addNote, dropNote, emptyNoteFile, forgetNotes, notesOn, recentNotes, rekeyNotes, type NoteFile } from './notes.ts'
import { addSend, answer, emptySendFile, forgetSends, putAway, rekeySends, sendsOf, type SendFile } from './sends.ts'
import { dropLater, emptyLaterFile, forgetLater, putAt, putLater, rekeyLater, shelfOf, type Later, type LaterFile } from './later.ts'
import { createStreamRelay } from './stream.ts'
import { addWish, emptyWishFile, resolve, view, vote, withdraw, type WishFile } from './wishlist.ts'

const NAVIDROME = process.env.NAVIDROME_URL ?? 'http://navidrome:4533'
const PORT = Number(process.env.PORT ?? 3000)
const DATA = process.env.DATA_DIR ?? '/data'

const auth = makeAuth(NAVIDROME)
const streams = createStreamRelay(NAVIDROME)
const accounts = createAccounts(NAVIDROME)

type Listened = Snapshot & { at: string }
const listened = new JsonFile<AlbumFile<Listened>>(join(DATA, 'listened.json'), emptyAlbumFile)
type Rating = Snapshot & { rating: number; at: string }
const ratings = new JsonFile<AlbumFile<Rating>>(join(DATA, 'ratings.json'), emptyAlbumFile)
// Staff picks: albums admins chose to show off on the albums page. Anyone reads; changes are admin-only (needsAdmin).
type Picked = Snapshot & { at: string }
const picks = new JsonFile<AlbumFile<Picked>>(join(DATA, 'picks.json'), emptyAlbumFile)
const placeholders = new JsonFile<PlaceholderFile>(join(DATA, 'placeholders.json'), emptyPlaceholders)
// Album requests: anyone posts and votes; resolving is admin-only (needsAdmin).
const wishlist = new JsonFile<WishFile>(join(DATA, 'wishlist.json'), emptyWishFile)

// Where each user's queue is, on the last device that played (handoff.ts).
const handoffs = new JsonFile<HandoffFile>(join(DATA, 'handoff.json'), emptyHandoffFile)
// The albums each user means to hear (later.ts).
const later = new JsonFile<LaterFile>(join(DATA, 'later.json'), emptyLaterFile)
// What users wrote in the margin of songs (notes.ts).
const notes = new JsonFile<NoteFile>(join(DATA, 'notes.json'), emptyNoteFile)
// Albums and songs users sent each other (sends.ts).
const sends = new JsonFile<SendFile>(join(DATA, 'sends.json'), emptySendFile)

// The day's scores at guessing songs (guess.ts).
const guesses = new JsonFile<GuessFile>(join(DATA, 'guess.json'), emptyGuessFile)
// Who blends with whom (blends.ts).
const blends = new JsonFile<BlendFile>(join(DATA, 'blends.json'), emptyBlendFile)

// Every user's plays, in plays/<user>.ndjson.
const plays = new Plays(join(DATA, 'plays'))

// Who is listening together, in memory (rooms.ts).
const rooms = createRooms()

const admin = createAdmin({
  navidrome: NAVIDROME,
  dataDir: DATA,
  imageCacheDir: process.env.IMAGE_CACHE_DIR ?? '/navcache/images',
  imageCacheLimit: parseSize(process.env.IMAGE_CACHE_SIZE ?? ''),
})

const MAX_BODY = 1 << 20

/** The authenticated caller: `handle` has checked the credentials before any route runs. */
const user = (req: IncomingMessage) => new URL(req.url ?? '/', 'http://niche').searchParams.get('u')!

const caller = (req: IncomingMessage) => user(req).toLowerCase()

/** The room a guest means: a query parameter, so no username is in a path, which is logged. */
const hostOf = (req: IncomingMessage) => new URL(req.url ?? '/', 'http://niche').searchParams.get('host') ?? ''

/** Who the caller can send to: the names on the server, no more than a request or a room shows anyone. */
const others = async (me: string) => (await plays.names()).filter((n) => n !== me)

/** The other half of a blend: a query parameter, like hostOf. */
const withOf = (req: IncomingMessage) => (new URL(req.url ?? '/', 'http://niche').searchParams.get('with') ?? '').toLowerCase()

const blendPage = async (file: BlendFile, me: string) => ({ blends: blendsOf(file, me), people: await others(me) })

const sendPage = async (file: SendFile, me: string) => ({ sends: sendsOf(file, me), people: await others(me) })

async function playsPage(req: IncomingMessage, who: string) {
  const since = Math.max(0, Math.trunc(Number(new URL(req.url ?? '/', 'http://niche').searchParams.get('since') ?? 0)) || 0)
  const rows = await plays.rows(who)
  // `total` tells the app when rows older than its copy came or went: an import on another device.
  return { user: who, total: rows.length, imported: rows.reduce((n, r) => n + (r.via ? 1 : 0), 0), ...encodeSince(rows, since) }
}

async function readJson(req: IncomingMessage, max = MAX_BODY): Promise<unknown> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > max) throw new HttpError(413, 'request body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

// A handler returns [status, body] to send as JSON, or a status when it has answered itself.
type Handler = (req: IncomingMessage, match: RegExpMatchArray, res: ServerResponse) => Promise<[number, unknown] | number>

const ID = '([^/]+)'
const routes: Array<[method: string, path: RegExp, handler: Handler]> = [
  ['GET', /^\/niche\/health$/, async () => [200, { status: 'ok' }]],

  // Audio without the leading ID3 tag (stream.ts). Resolves once the headers are sent, so the
  // request log shows the time to first byte, not how long the listener took to download.
  [
    'GET',
    /^\/niche\/stream$/,
    async (req, _match, res) => {
      try {
        return await streams.serve(new URL(req.url ?? '/', 'http://niche').searchParams, req.headers.range, res)
      } catch (err) {
        if (res.headersSent) throw err
        throw new HttpError(502, 'cannot stream from Navidrome')
      }
    },
  ],

  ['GET', /^\/niche\/listened$/, async () => [200, await listened.read()]],
  [
    'PUT',
    new RegExp(`^/niche/listened/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      const entry: Listened = { at: new Date().toISOString(), ...snapshot(await readJson(req)) }
      await listened.update((f) => void (f.albums[id] = entry))
      return [200, entry]
    },
  ],
  [
    'DELETE',
    new RegExp(`^/niche/listened/${ID}$`),
    async (_req, [, raw]) => {
      const id = albumId(raw!)
      await listened.update((f) => void delete f.albums[id])
      return [200, {}]
    },
  ],

  ['GET', /^\/niche\/picks$/, async () => [200, await picks.read()]],
  [
    'PUT',
    new RegExp(`^/niche/picks/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      const entry: Picked = { at: new Date().toISOString(), ...snapshot(await readJson(req)) }
      await picks.update((f) => void (f.albums[id] = entry))
      return [200, entry]
    },
  ],
  [
    'DELETE',
    new RegExp(`^/niche/picks/${ID}$`),
    async (_req, [, raw]) => {
      const id = albumId(raw!)
      await picks.update((f) => void delete f.albums[id])
      return [200, {}]
    },
  ],

  ['GET', /^\/niche\/ratings$/, async () => [200, await ratings.read()]],
  [
    'PUT',
    new RegExp(`^/niche/ratings/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      const body = (await readJson(req)) as { rating?: unknown }
      const change = { id, rating: rating(body?.rating), snap: snapshot(body) }
      const at = new Date().toISOString()
      const file = await ratings.update((f) => applyRating(f, change, at))
      return [200, file.albums[id] ?? {}]
    },
  ],
  // The RYM import: a timestamped backup of ratings.json first, so an import can be undone.
  [
    'PUT',
    /^\/niche\/ratings$/,
    async (req) => {
      const batch = ratingBatch(await readJson(req))
      const backup = join(DATA, `ratings.backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
      // backup is taken just before the queued write; fine for one user.
      await copyFile(ratings.path, backup).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      })
      const at = new Date().toISOString()
      await ratings.update((f) => batch.forEach((c) => applyRating(f, c, at)))
      return [200, { applied: batch.length, backup: backup.split('/').pop() }]
    },
  ],

  // The caller's own plays newer than ?since=<uts>, dictionary-encoded (see plays.ts).
  ['GET', /^\/niche\/plays$/, async (req) => [200, await playsPage(req, user(req))]],
  // The app reports each play once it counts (half the track or 4 minutes). Always the caller's
  // own log; a retry of the same play is not stored twice.
  [
    'POST',
    /^\/niche\/plays$/,
    async (req) => {
      const row = playRow(await readJson(req))
      return [200, { added: await plays.add(user(req), row) }]
    },
  ],

  // A listening history from another service, into the caller's own log; DELETE takes all of it out again.
  ['POST', /^\/niche\/plays\/import$/, async (req) => [200, { added: await plays.addMany(user(req), importRows(await readJson(req))) }]],
  ['DELETE', /^\/niche\/plays\/import$/, async (req) => [200, { removed: await plays.dropImported(user(req)) }]],

  // Every wishlist route answers with the whole list as the caller sees it (wishlist.ts). Names
  // are lowercased: Navidrome signs in "Ann" and "ann" as one user, who gets one vote.
  ['GET', /^\/niche\/wishlist$/, async (req) => [200, { wishes: view(await wishlist.read(), caller(req)) }]],
  [
    'POST',
    /^\/niche\/wishlist$/,
    async (req) => {
      const body = await readJson(req)
      const file = await wishlist.update((f) => void addWish(f, body, caller(req), new Date().toISOString()))
      return [200, { wishes: view(file, caller(req)) }]
    },
  ],
  [
    'PUT',
    new RegExp(`^/niche/wishlist/${ID}/vote$`),
    async (req, [, id]) => {
      const body = await readJson(req)
      const file = await wishlist.update((f) => vote(f, id!, caller(req), body))
      return [200, { wishes: view(file, caller(req)) }]
    },
  ],
  [
    'DELETE',
    new RegExp(`^/niche/wishlist/${ID}$`),
    async (req, [, id]) => [200, { wishes: view(await wishlist.update((f) => withdraw(f, id!, caller(req))), caller(req)) }],
  ],
  [
    'PUT',
    new RegExp(`^/niche/admin/wishlist/${ID}$`),
    async (req, [, id]) => {
      const body = await readJson(req)
      const file = await wishlist.update((f) => resolve(f, id!, caller(req), body, new Date().toISOString()))
      return [200, { wishes: view(file, caller(req)) }]
    },
  ],

  // Listening together. /niche/room is the caller's own room, or with ?host= the one they are a guest in.
  ['GET', /^\/niche\/rooms$/, async () => [200, { rooms: rooms.list() }]],
  ['PUT', /^\/niche\/room$/, async (req) => [200, rooms.report(caller(req), await readJson(req))]],
  ['DELETE', /^\/niche\/room$/, async (req) => (rooms.close(caller(req)), [200, {}])],
  ['GET', /^\/niche\/room$/, async (req) => [200, rooms.follow(hostOf(req), caller(req))]],
  ['DELETE', /^\/niche\/room\/guest$/, async (req) => (rooms.leave(hostOf(req), caller(req)), [200, {}])],
  ['POST', /^\/niche\/room\/songs$/, async (req) => (rooms.add(hostOf(req), caller(req), await readJson(req)), [200, {}])],

  // Music from one user to another. Each answers with what the caller has: sent, received, and who there is to send to.
  ['GET', /^\/niche\/sends$/, async (req) => [200, await sendPage(await sends.read(), caller(req))]],
  [
    'POST',
    /^\/niche\/sends$/,
    async (req) => {
      const me = caller(req)
      const [body, people] = await Promise.all([readJson(req), others(me)])
      return [200, await sendPage(await sends.update((f) => void addSend(f, body, me, people, new Date().toISOString())), me)]
    },
  ],
  [
    'PUT',
    new RegExp(`^/niche/sends/${ID}$`),
    async (req, [, id]) => {
      const body = await readJson(req)
      return [200, await sendPage(await sends.update((f) => answer(f, id!, caller(req), body, new Date().toISOString())), caller(req))]
    },
  ],
  ['DELETE', new RegExp(`^/niche/sends/${ID}$`), async (req, [, id]) => [200, await sendPage(await sends.update((f) => putAway(f, id!, caller(req))), caller(req))]],

  // Your shelf of albums to hear later.
  ['GET', /^\/niche\/later$/, async (req) => [200, shelfOf(await later.read(), caller(req))]],
  [
    'PUT',
    new RegExp(`^/niche/later/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      const body = await readJson(req)
      let entry: Later = { ...snapshot(body), at: putAt((body as { at?: unknown }).at, Date.now()) }
      await later.update((f) => void (entry = putLater(f, caller(req), id, entry, (body as { was?: unknown }).was)))
      return [200, entry]
    },
  ],
  [
    'DELETE',
    new RegExp(`^/niche/later/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      await later.update((f) => dropLater(f, caller(req), id))
      return [200, {}]
    },
  ],

  // The past days' scores at guessing songs, everyone's.
  ['GET', /^\/niche\/guess$/, async () => [200, { days: (await guesses.read()).days }]],
  [
    'PUT',
    /^\/niche\/guess$/,
    async (req) => {
      const result = guessResult(await readJson(req), Date.now())
      return [200, { days: (await guesses.update((f) => putGuess(f, caller(req), result, Date.now()))).days }]
    },
  ],

  // The caller's queue on the last device that played it, to go on with on another.
  ['GET', /^\/niche\/handoff$/, async (req) => [200, handoffOf(await handoffs.read(), caller(req), Date.now())]],
  [
    'PUT',
    /^\/niche\/handoff$/,
    async (req) => {
      const said = handoffReport(await readJson(req), new Date().toISOString())
      let answer = {}
      await handoffs.update((f) => void (answer = storeHandoff(f, caller(req), said)))
      return [200, answer]
    },
  ],

  // Notes on songs: one song's with ?song=, else the newest by others. A change answers with the song's.
  [
    'GET',
    /^\/niche\/notes$/,
    async (req) => {
      const song = new URL(req.url ?? '/', 'http://niche').searchParams.get('song')
      const file = await notes.read()
      return [200, { notes: song ? notesOn(file, song, caller(req)) : recentNotes(file, caller(req), Date.now()) }]
    },
  ],
  [
    'POST',
    /^\/niche\/notes$/,
    async (req) => {
      const body = await readJson(req)
      let song = ''
      const file = await notes.update((f) => void (song = addNote(f, body, caller(req), new Date().toISOString()).song.id))
      return [200, { notes: notesOn(file, song, caller(req)) }]
    },
  ],
  [
    'DELETE',
    new RegExp(`^/niche/notes/${ID}$`),
    async (req, [, id]) => {
      let song = ''
      const file = await notes.update((f) => void (song = dropNote(f, id!, caller(req)).song.id))
      return [200, { notes: notesOn(file, song, caller(req)) }]
    },
  ],

  // Blends. /niche/blend is one of them: both digests, so both sides work out the same mix.
  ['GET', /^\/niche\/blends$/, async (req) => [200, await blendPage(await blends.read(), caller(req))]],
  [
    'POST',
    /^\/niche\/blends$/,
    async (req) => {
      const me = caller(req)
      const [body, people] = await Promise.all([readJson(req), others(me)])
      return [200, await blendPage(await blends.update((f) => askBlend(f, body, me, people, new Date().toISOString())), me)]
    },
  ],
  ['DELETE', /^\/niche\/blends$/, async (req) => [200, await blendPage(await blends.update((f) => endBlend(f, caller(req), withOf(req))), caller(req))]],
  [
    'GET',
    /^\/niche\/blend$/,
    async (req) => {
      const [me, who] = [caller(req), withOf(req)]
      needBlend(await blends.read(), me, who)
      const now = Date.now() / 1000
      const [mine, theirs] = await Promise.all([plays.rows(me), plays.rows(who)])
      return [200, { mine: digest(mine, now), theirs: digest(theirs, now) }]
    },
  ],

  // Admin only: `handle` checks adminRole before these run (see needsAdmin).
  ['GET', /^\/niche\/admin\/status$/, async (req) => [200, await admin.status(new URL(req.url ?? '/', 'http://niche').searchParams)]],
  ['GET', /^\/niche\/admin\/history$/, async () => [200, { samples: admin.history() }]],
  // Everyone's play history. The user is a query parameter, never part of the
  // path, so it stays out of the request log and the admin tab's route table.
  ['GET', /^\/niche\/admin\/listeners$/, async () => [200, { users: await plays.users() }]],
  [
    'GET',
    /^\/niche\/admin\/plays$/,
    async (req) => {
      const who = new URL(req.url ?? '/', 'http://niche').searchParams.get('user')
      if (!who) throw new HttpError(400, 'user is required')
      return [200, await playsPage(req, who)]
    },
  ],
  // Accounts (accounts.ts). Each body carries the acting admin's own password as `adminPassword`;
  // the username stays out of the path, like the plays route above.
  [
    'POST',
    /^\/niche\/admin\/users$/,
    async (req) => {
      const body = (await readJson(req)) as { adminPassword?: unknown }
      const made = await accounts.create(user(req), body?.adminPassword, body)
      // The account exists now; a failed log only means it is listed after its first play.
      await plays.open(made.user).catch(() => console.error('cannot open a play log for a new account'))
      return [200, made]
    },
  ],
  [
    'DELETE',
    /^\/niche\/admin\/users$/,
    async (req) => {
      const body = (await readJson(req)) as { adminPassword?: unknown; user?: unknown }
      const gone = await accounts.remove(user(req), body?.adminPassword, body?.user)
      // Before the rest, or their open app would bring some of it back within the five minutes a sign-in is trusted.
      auth.forget(gone.user)
      await Promise.all([plays.retire(gone.user), admin.forget(gone.user), sends.update((f) => forgetSends(f, gone.user.toLowerCase())), notes.update((f) => forgetNotes(f, gone.user.toLowerCase())), handoffs.update((f) => forgetHandoff(f, gone.user.toLowerCase())), later.update((f) => forgetLater(f, gone.user.toLowerCase())), guesses.update((f) => forgetGuess(f, gone.user.toLowerCase())), blends.update((f) => forgetBlends(f, gone.user.toLowerCase()))]).catch(() => console.error('removed an account, but cannot retire its play log, last-seen entry, sends, notes, queue, shelf, scores or blends'))
      return [200, gone]
    },
  ],

  // Blurred stand-ins for covers (placeholders.ts). Anyone reads; a POST is admin-only (needsAdmin).
  ['GET', /^\/niche\/placeholders$/, async () => [200, await placeholders.read()]],
  // The body lists every cover id the library has. Entries for others are dropped, and up to
  // BATCH missing ones are fetched from Navidrome with the caller's own credentials.
  [
    'POST',
    /^\/niche\/placeholders$/,
    async (req) => {
      const ids = coverIds(await readJson(req, 8 * MAX_BODY))
      const have = (await placeholders.read()).covers
      const missing = ids.filter((id) => !Object.hasOwn(have, id))
      const creds = new URL(req.url ?? '/', 'http://niche').searchParams
      const added: Record<string, string> = {}
      for (const id of missing.slice(0, BATCH)) {
        const q = new URLSearchParams({ u: creds.get('u') ?? '', t: creds.get('t') ?? '', s: creds.get('s') ?? '', v: '1.16.1', c: 'niche', id, size: String(PX) })
        try {
          added[id] = await fetchPlaceholder(`${NAVIDROME}/rest/getCoverArt.view?${q}`)
        } catch {
          /* Navidrome unreachable: tried again on the next batch */
        }
      }
      await placeholders.update((f) => merge(f, ids, added))
      return [200, { covers: added, remaining: missing.length - Object.keys(added).length }]
    },
  ],

  // An album id changed after a retag; the client found the new one by snapshot.
  [
    'POST',
    /^\/niche\/rekey$/,
    async (req) => {
      const moves = await readJson(req)
      let moved = 0
      for (const file of [listened, ratings, picks]) await file.update((f) => void (moved += rekey(f, moves)))
      await sends.update((f) => rekeySends(f, moves))
      await notes.update((f) => rekeyNotes(f, moves))
      await later.update((f) => rekeyLater(f, moves))
      return [200, { moved }]
    },
  ],
]

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** `who.user` is set once the credentials are accepted, for the admin tab's users. */
async function handle(req: IncomingMessage, res: ServerResponse, who: { user?: string }): Promise<number> {
  const url = new URL(req.url ?? '/', 'http://niche')
  const found = routes.map(([m, re, h]) => [m, url.pathname.match(re), h] as const).filter(([, match]) => match)
  if (!found.length) return send(res, 404, { error: 'not found' }), 404
  const route = found.find(([m]) => m === req.method)
  if (!route) return send(res, 405, { error: 'method not allowed' }), 405

  const checked = await auth(url.searchParams)
  if (checked === 'unavailable') return send(res, 503, { error: 'cannot reach Navidrome to check credentials' }), 503
  if (checked === 'denied') return send(res, 401, { error: 'unauthorised' }), 401
  who.user = url.searchParams.get('u') ?? undefined
  if (needsAdmin(req.method ?? '', url.pathname)) {
    const role = await auth.admin(url.searchParams)
    if (role === 'unavailable') return send(res, 503, { error: 'cannot reach Navidrome to check credentials' }), 503
    if (role === 'denied') return send(res, 401, { error: 'unauthorised' }), 401
    if (role === 'forbidden') return send(res, 403, { error: 'admins only' }), 403
  }

  try {
    const out = await route[2](req, route[1]!, res)
    if (typeof out === 'number') return out
    const [status, body] = out
    send(res, status, body)
    return status
  } catch (err) {
    if (!(err instanceof HttpError)) throw err
    send(res, err.status, { error: err.message })
    return err.status
  }
}

createServer(async (req, res) => {
  const start = performance.now()
  // Log method, path (never the query: it holds the credentials), status and duration.
  const path = (req.url ?? '').split('?')[0]
  let status = 500
  const who: { user?: string } = {}
  try {
    status = await handle(req, res, who)
  } catch (err) {
    console.error(`${req.method} ${path} failed:`, err instanceof Error ? err.message : err)
    if (!res.headersSent) send(res, 500, { error: 'internal error' })
  }
  const ms = Math.round(performance.now() - start)
  // Unknown paths share one row, so junk requests can't flood the admin tab's route table.
  admin.record(req.method ?? '', routes.some(([, re]) => re.test(path ?? '')) ? (path ?? '') : '(unknown path)', status, ms, who.user)
  // A room is asked about every two seconds by everyone in it: only its trouble is worth a line.
  if (path !== '/niche/room' || status >= 400) console.log(`${req.method} ${path} ${status} ${ms}ms`) // never the user
}).listen(PORT, () => console.log(`niche listening on :${PORT}`))
