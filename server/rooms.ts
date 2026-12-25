// Listening together: one account hosts a room, others follow it. The host's app reports the song,
// the place in it and what comes next; followers ask every couple of seconds and play the same from
// their own stream. Kept in memory only: a room is what is happening now, and a restart ends it.
import { HttpError } from './albums.ts'

/** A room or a guest not heard from in this long is gone. A paused page in the background may only get to report once a minute. */
export const TTL = 90_000
/** Songs a room tells its guests about, and songs guests may have waiting for the host's app. */
export const AHEAD = 50
const SONG_ID = /^[\w-]{1,64}$/

interface Room {
  host: string
  song: string
  /** Seconds into the song at `at` (ms). */
  position: number
  playing: boolean
  next: string[]
  at: number
  guests: Map<string, number>
  /** Songs guests added, until the host's app says it has them. */
  added: Added[]
  count: number
}

export interface Added {
  n: number
  id: string
  by: string
}

export interface RoomView {
  host: string
  song: string
  /** Where the host is now, if they have played on since their app last reported. */
  position: number
  playing: boolean
  next: string[]
  /** Seconds since the host's app last reported. */
  age: number
  guests: string[]
}

const songId = (x: unknown) => {
  if (typeof x !== 'string' || !SONG_ID.test(x)) throw new HttpError(400, 'a song id is required')
  return x
}

export function createRooms(now: () => number = Date.now) {
  const rooms = new Map<string, Room>()

  function prune() {
    for (const [host, r] of rooms) {
      if (now() - r.at > TTL) rooms.delete(host)
      else for (const [guest, seen] of r.guests) if (now() - seen > TTL) r.guests.delete(guest)
    }
  }
  function find(host: string) {
    prune()
    const room = rooms.get(host.toLowerCase())
    if (!room) throw new HttpError(404, 'that room is closed')
    return room
  }
  const view = (r: Room): RoomView => {
    const age = (now() - r.at) / 1000
    return { host: r.host, song: r.song, position: r.position + (r.playing ? age : 0), playing: r.playing, next: r.next, age, guests: [...r.guests.keys()] }
  }

  return {
    /** Every open room: who hosts, what plays, who is there. */
    list() {
      prune()
      return [...rooms.values()].map(view)
    },

    /** The host's app reports; the first report opens the room. `ack` is the last added song it has queued. */
    report(host: string, body: unknown): { guests: string[]; added: Added[] } {
      prune()
      const b = (body ?? {}) as { song?: unknown; position?: unknown; playing?: unknown; next?: unknown; ack?: unknown }
      const song = songId(b.song)
      if (typeof b.position !== 'number' || !Number.isFinite(b.position) || b.position < 0) throw new HttpError(400, 'position must be seconds')
      if (!Array.isArray(b.next)) throw new HttpError(400, 'next must be a list of song ids')
      const next = b.next.slice(0, AHEAD).map(songId)
      const had = rooms.get(host)
      const ack = typeof b.ack === 'number' && Number.isSafeInteger(b.ack) ? b.ack : 0
      const room: Room = {
        host,
        song,
        position: b.position,
        playing: b.playing === true,
        next,
        at: now(),
        guests: had?.guests ?? new Map(),
        added: (had?.added ?? []).filter((a) => a.n > ack),
        // A room made again (a restart, a laptop asleep) counts on from what the host's app has already.
        count: Math.max(had?.count ?? 0, ack),
      }
      rooms.set(host, room)
      // Hosting and following at once would pass one room's songs on to another.
      for (const r of rooms.values()) r.guests.delete(host)
      return { guests: [...room.guests.keys()], added: room.added }
    },

    close: (host: string) => void rooms.delete(host),

    /** A guest asks what plays, which is also how they are in the room. */
    follow(host: string, guest: string): RoomView {
      const room = find(host)
      if (room.host === guest) throw new HttpError(409, 'that is your own room')
      room.guests.set(guest, now())
      return view(room)
    },

    leave(host: string, guest: string) {
      rooms.get(host.toLowerCase())?.guests.delete(guest)
    },

    /** A guest's songs for the host's queue, in order; all of them or none. */
    add(host: string, guest: string, body: unknown) {
      const room = find(host)
      if (!room.guests.has(guest)) throw new HttpError(409, 'join the room first')
      const ids = (body as { ids?: unknown } | null)?.ids
      if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, 'ids must be a list of song ids')
      if (room.added.length + ids.length > AHEAD) throw new HttpError(409, 'too many songs are waiting already')
      for (const id of ids.map(songId)) room.added.push({ n: ++room.count, id, by: guest })
    },
  }
}
