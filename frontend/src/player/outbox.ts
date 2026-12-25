// Plays on their way to the server. Each is written down first and crossed off once Navidrome (its
// counts, Last.fm) and the sidecar (the app's own history) have it, so a play heard with the
// connection down, or while the server restarts, arrives later instead of never. Per user, in
// localStorage; sign-out clears it (session.ts).
import type { Play } from '../api/niche'
import { SubsonicError } from '../api/subsonic'

export const OUTBOX_KEY = 'niche.unsent.'
const MAX = 2000
const AGAIN = 60_000

export interface Unsent {
  id: string
  /** When it started, in ms. */
  at: number
  play: Play
  /** Who has it already. */
  counted?: boolean
  stored?: boolean
}

export interface Senders {
  /** To Navidrome. */
  count: (id: string, at: number) => Promise<unknown>
  /** To the sidecar, which takes a repeat for the same play. */
  store: (play: Play) => Promise<unknown>
}

/** What a failed try says: nobody there (the rest can wait too), this one failed there, or it was read and turned down. */
const verdict = (err: unknown) => (!(err instanceof SubsonicError) || err.kind !== 'server' ? 'away' : err.code === undefined || err.code >= 500 ? 'again' : 'no')

export class Outbox {
  #busy: Promise<void> | null = null
  #timer: ReturnType<typeof setTimeout> | undefined
  #key: string
  #to: Senders
  #storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  /** For when the storage won't take it: then it lasts as long as the page. */
  #memory: Unsent[] | null = null

  constructor(user: string, to: Senders, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage) {
    this.#key = OUTBOX_KEY + user
    this.#to = to
    this.#storage = storage
  }

  get waiting(): Unsent[] {
    if (this.#memory) return this.#memory
    try {
      const raw = JSON.parse(this.#storage.getItem(this.#key) ?? '[]') as Unsent[]
      return Array.isArray(raw) ? raw.filter((x) => typeof x?.id === 'string' && Number.isFinite(x.at) && typeof x.play?.uts === 'number') : []
    } catch {
      return []
    }
  }

  #write(list: Unsent[]) {
    if (this.#memory) return void (this.#memory = list)
    try {
      if (list.length) this.#storage.setItem(this.#key, JSON.stringify(list.slice(-MAX)))
      else this.#storage.removeItem(this.#key)
    } catch {
      this.#memory = list
    }
  }

  add(x: Unsent): Promise<void> {
    this.#write([...this.waiting, x])
    // One being sent took its list before this one came.
    return this.#busy ? this.#busy.then(() => this.flush()) : this.flush()
  }

  /** Sends what waits, oldest first, until something says the server isn't there. */
  flush(): Promise<void> {
    clearTimeout(this.#timer)
    // One tab at a time, where the browser can tell: two would count a play twice.
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    return (this.#busy ??= (locks ? locks.request(this.#key, () => this.#send()) : this.#send()).finally(() => (this.#busy = null)))
  }

  async #send() {
    for (const x of this.waiting) {
      let away = false
      const attempt = async (has: 'counted' | 'stored', send: () => Promise<unknown>) => {
        if (x[has]) return
        try {
          await send()
          x[has] = true
        } catch (err) {
          const v = verdict(err)
          if (v === 'no') x[has] = true
          if (v === 'away') away = true
        }
      }
      await Promise.all([attempt('counted', () => this.#to.count(x.id, x.at)), attempt('stored', () => this.#to.store(x.play))])
      const done = x.counted && x.stored
      // Read again: a play may have been added meanwhile.
      this.#write(this.waiting.flatMap((y) => (y.id !== x.id || y.at !== x.at ? [y] : done ? [] : [x])))
      if (away) break
    }
    if (this.waiting.length) this.#timer = setTimeout(() => void this.flush(), AGAIN)
  }

  stop() {
    clearTimeout(this.#timer)
  }
}
