// Every user's play history: one file per Navidrome user, plays/<user>.ndjson,
// one compact JSON row per line, appended as the app reports plays. Last.fm stopped answering
// API reads without Pro on 2026-12-01 (error 33), so this is the history the app shows. The
// sidecar only stores and serves rows; the browser aggregates and matches them.
// Navidrome still forwards scrobbles to Last.fm on its own (A2); nothing here submits them.
import { appendFile, mkdir, readdir, readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { HttpError } from './albums.ts'

export interface Scrobble {
  uts: number
  artist: string
  album: string
  track: string
  mbid?: string
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Identity of a play. A JSON array, so a "|" in a name can't make two rows collide. */
export const rowKey = (s: Pick<Scrobble, 'uts' | 'artist' | 'track'>) => JSON.stringify([s.uts, s.artist, s.track])

/** Rows newer than `since`, dictionary-encoded: `rows` are [uts, artistIdx, albumIdx, trackIdx]. */
export function encodeSince(rows: Scrobble[], since: number) {
  const dicts = { artists: [] as string[], albums: [] as string[], tracks: [] as string[] }
  const idx = { artists: new Map<string, number>(), albums: new Map<string, number>(), tracks: new Map<string, number>() }
  const at = (kind: keyof typeof dicts, v: string) => {
    let i = idx[kind].get(v)
    if (i === undefined) idx[kind].set(v, (i = dicts[kind].push(v) - 1))
    return i
  }
  const out: Array<[number, number, number, number]> = []
  for (const r of rows) if (r.uts > since) out.push([r.uts, at('artists', r.artist), at('albums', r.album), at('tracks', r.track)])
  return { ...dicts, rows: out }
}

const MAX_TEXT = 1000

/** A play as the app reports it: { uts, artist, album, track }. Throws 400 on anything else. */
export function playRow(body: unknown, now = Date.now()): Scrobble {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const text = (k: string, required: boolean) => {
    const v = b[k] ?? (required ? undefined : '')
    if (typeof v !== 'string' || v.length > MAX_TEXT || (required && !v.trim())) throw new HttpError(400, `${k} must be a string of at most ${MAX_TEXT} characters`)
    return v
  }
  const uts = b.uts
  if (typeof uts !== 'number' || !Number.isInteger(uts) || uts <= 0 || uts > now / 1000 + 86400) throw new HttpError(400, 'uts must be unix seconds, not in the future')
  return { uts, artist: text('artist', true), album: text('album', false), track: text('track', true) }
}

/**
 * The authenticated username as a file name. Navidrome finds a user without regard to case, so
 * "Owner" signs in as "owner": lowercased, so both write one log. Percent-encoded, so it never
 * contains a "/".
 */
export const fileFor = (user: string) => `${encodeURIComponent(user.toLowerCase())}.ndjson`

interface Log {
  path: string
  /** Newest first. */
  rows: Scrobble[]
  keys: Set<string>
  /** The file ends in a torn line (a crash mid-append): start the next append on a new line. */
  torn: boolean
}

async function load(path: string): Promise<Log> {
  let text = ''
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const log: Log = { path, rows: [], keys: new Set(), torn: text.length > 0 && !text.endsWith('\n') }
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      const r = JSON.parse(line) as Scrobble
      if (!Number.isInteger(r.uts) || typeof r.artist !== 'string' || typeof r.track !== 'string') continue
      const k = rowKey(r)
      if (log.keys.has(k)) continue
      log.keys.add(k)
      log.rows.push({ ...r, album: str(r.album) })
    } catch {
      // a torn line: skip
    }
  }
  log.rows.sort((a, b) => b.uts - a.uts)
  return log
}

/** The play logs, each read once and then kept in memory. All appends go through one queue. */
export class Plays {
  dir: string
  #logs = new Map<string, Promise<Log>>()
  #queue: Promise<unknown> = Promise.resolve()

  constructor(dir: string) {
    this.dir = dir
  }

  #log(user: string): Promise<Log> {
    user = user.toLowerCase()
    let log = this.#logs.get(user)
    if (!log) {
      log = load(join(this.dir, fileFor(user)))
      this.#logs.set(user, log)
      log.catch(() => this.#logs.delete(user)) // a read error is retried next time
    }
    return log
  }

  /** A user's plays, newest first. Empty for a user who never played anything. */
  async rows(user: string): Promise<Scrobble[]> {
    return (await this.#log(user)).rows
  }

  /** Appends a play unless it is already stored (a retry). Resolves to whether it was new. */
  add(user: string, row: Scrobble): Promise<boolean> {
    const run = this.#queue.then(async () => {
      const log = await this.#log(user)
      const k = rowKey(row)
      if (log.keys.has(k)) return false
      try {
        await mkdir(this.dir, { recursive: true })
        await appendFile(log.path, (log.torn ? '\n' : '') + JSON.stringify(row) + '\n')
      } catch {
        // Not the error itself: its message holds the path, and so the username.
        throw new HttpError(500, 'cannot write the play log')
      }
      log.torn = false
      log.keys.add(k)
      const i = log.rows.findIndex((r) => r.uts <= row.uts)
      log.rows.splice(i < 0 ? log.rows.length : i, 0, row)
      return true
    })
    this.#queue = run.catch(() => {})
    return run
  }

  /** An empty log for a new account, so the admin tab lists it before its first play. */
  open(user: string): Promise<void> {
    const run = this.#queue.then(async () => {
      await mkdir(this.dir, { recursive: true })
      await appendFile(join(this.dir, fileFor(user)), '')
    })
    this.#queue = run.catch(() => {})
    return run
  }

  /**
   * A removed account's log is renamed to <user>.ndjson.removed-<time>: off the admin tab, kept on
   * disk. A new account with the same name starts an empty log.
   */
  retire(user: string): Promise<void> {
    const run = this.#queue.then(async () => {
      const path = join(this.dir, fileFor(user))
      await rename(path, `${path}.removed-${new Date().toISOString().replace(/[:.]/g, '-')}`).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      })
      this.#logs.delete(user.toLowerCase())
    })
    this.#queue = run.catch(() => {})
    return run
  }

  /** The names with a play log: every account that has played something, or was made in the app. */
  async names(): Promise<string[]> {
    try {
      return (await readdir(this.dir)).filter((n) => n.endsWith('.ndjson')).map((n) => decodeURIComponent(n.slice(0, -'.ndjson'.length)))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      return []
    }
  }

  /** Everyone with a play log: most plays first. */
  async users(): Promise<Array<{ user: string; plays: number; lastUts: number }>> {
    const out = []
    for (const user of await this.names()) {
      const rows = await this.rows(user)
      out.push({ user, plays: rows.length, lastUts: rows[0]?.uts ?? 0 })
    }
    return out.sort((a, b) => b.plays - a.plays)
  }
}
