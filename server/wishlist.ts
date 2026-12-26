// The wishlist: albums users would like added to the library. Any signed-in user
// posts a request and votes on the others; an admin resolves it as added or declined. Votes are
// stored as lists of usernames, so who voted what never leaves the sidecar: GET returns counts
// and the caller's own vote only.
import { randomUUID } from 'node:crypto'
import { HttpError, snapshot, type Snapshot } from './albums.ts'

export type Outcome = 'added' | 'declined'

export interface Wish extends Snapshot {
  id: string
  note?: string
  by: string
  at: string
  votes: { up: string[]; down: string[] }
  resolved?: { outcome: Outcome; by: string; at: string }
}

export interface WishFile {
  version: 1
  wishes: Wish[]
}

export const emptyWishFile = (): WishFile => ({ version: 1, wishes: [] })

/** What a caller sees of one request. `mine` is their own vote. */
export type WishView = Omit<Wish, 'votes'> & { up: number; down: number; mine: 1 | -1 | 0 }

// a cap per user instead of a rate limit; Caddy's "api" zone already limits requests.
export const OPEN_PER_USER = 20
const NOTE_MAX = 1000
const WISH_ID = /^[0-9a-f-]{36}$/

const key = (s: Snapshot) => `${s.artist.trim().toLowerCase()}\0${s.name.trim().toLowerCase()}`

function find(file: WishFile, id: string): Wish {
  const wish = WISH_ID.test(id) ? file.wishes.find((w) => w.id === id) : undefined
  if (!wish) throw new HttpError(404, 'no such request')
  return wish
}

/** Validates the body { artist, name, year?, note? } and adds the request, upvoted by its poster. */
export function addWish(file: WishFile, body: unknown, by: string, at: string): Wish {
  const snap = snapshot(body)
  const note = (body as { note?: unknown }).note
  if (note !== undefined && note !== '' && (typeof note !== 'string' || note.length > NOTE_MAX)) throw new HttpError(400, `note must be text up to ${NOTE_MAX} characters`)
  const open = file.wishes.filter((w) => !w.resolved)
  if (open.some((w) => key(w) === key(snap))) throw new HttpError(409, 'already requested: vote on it instead')
  if (open.filter((w) => w.by === by).length >= OPEN_PER_USER) throw new HttpError(409, `you have ${OPEN_PER_USER} open requests already`)
  const wish: Wish = { id: randomUUID(), ...snap, ...(typeof note === 'string' && note.trim() && { note: note.trim() }), by, at, votes: { up: [by], down: [] } }
  file.wishes.push(wish)
  return wish
}

/** 1 up, -1 down, 0 clears the caller's vote. Closed requests take no votes. */
export function vote(file: WishFile, id: string, user: string, body: unknown) {
  const v = (body as { vote?: unknown } | null)?.vote
  if (v !== 1 && v !== -1 && v !== 0) throw new HttpError(400, 'vote must be 1, -1 or 0')
  const wish = find(file, id)
  if (wish.resolved) throw new HttpError(409, 'this request is closed')
  wish.votes.up = wish.votes.up.filter((u) => u !== user)
  wish.votes.down = wish.votes.down.filter((u) => u !== user)
  if (v === 1) wish.votes.up.push(user)
  if (v === -1) wish.votes.down.push(user)
}

/** The poster takes their own request back while it is open. Someone else's stays, votes or not. */
export function withdraw(file: WishFile, id: string, user: string) {
  const wish = find(file, id)
  if (wish.by !== user) throw new HttpError(409, 'only who asked can withdraw it')
  if (wish.resolved) throw new HttpError(409, 'this request is closed')
  file.wishes = file.wishes.filter((w) => w !== wish)
}

/** Admin only: close as added or declined, or reopen with outcome null. */
export function resolve(file: WishFile, id: string, by: string, body: unknown, at: string) {
  const outcome = (body as { outcome?: unknown } | null)?.outcome
  if (outcome !== 'added' && outcome !== 'declined' && outcome !== null) throw new HttpError(400, "outcome must be 'added', 'declined' or null")
  const wish = find(file, id)
  if (outcome === null) delete wish.resolved
  else wish.resolved = { outcome, by, at }
}

export function view(file: WishFile, user: string): WishView[] {
  return file.wishes.map(({ votes, ...w }) => ({
    ...w,
    up: votes.up.length,
    down: votes.down.length,
    mine: votes.up.includes(user) ? 1 : votes.down.includes(user) ? -1 : 0,
  }))
}
