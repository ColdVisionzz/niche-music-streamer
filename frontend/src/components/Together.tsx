// Listening together (server/rooms.ts). The host's app says what it plays; a guest's app follows it
// with its own stream, so everyone keeps their own volume, equalizer and play history. A guest's
// "play next" and "add to queue" go to the host's queue. `startRoom` and `joinRoom` from anywhere;
// the keeper is mounted once in App.tsx.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Song } from '../api/subsonic'
import type { RoomView } from '../api/niche'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { connectAudio } from '../player/analyser'
import { loadSongs } from '../lib/songs'
import { follow, names } from '../lib/together'
import { isManual, noted, noteOf } from '../lib/queueOrigin'
import { commands } from '../lib/commands'
import { navigate, useRoute } from '../lib/router'
import { cx } from '../lib/format'
import { stopRadio, useRadio } from './Radio'
import { Status } from './Status'
import { copy } from './TrackActions'
import * as I from './Icons'
import s from './Player.module.css'
import lib from './Library.module.css'

type State = { role: 'host'; guests: string[] } | { role: 'guest'; host: string; guests: string[] } | null
let state: State = null
let rooms: RoomView[] = []
const subscribers = new Set<() => void>()
const tell = () => subscribers.forEach((cb) => cb())
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function set(next: State) {
  state = next
  tell()
}
/** Your part in a room now, if any. */
export const useTogether = () => useSyncExternalStore(subscribe, () => state)

/** Opens your room: whoever joins hears what you play. */
export const startRoom = () => set({ role: 'host', guests: [] })
export function joinRoom(host: string) {
  // In the click: the song starts once the room has answered, too late for a browser to allow a new audio graph.
  connectAudio()
  set({ role: 'guest', host: host.toLowerCase(), guests: [] })
}
export const leaveRoom = () => set(null)

commands.push(
  {
    id: 'together',
    title: 'listen together',
    keywords: ['room', 'jam', 'party', 'share', 'friends'],
    run: ({ player: p }) => {
      if (state) return leaveRoom()
      if (!p.current) return 'play something first: a room plays what you play'
      startRoom()
    },
  },
  {
    id: 'join',
    title: 'join',
    args: '<user>',
    keywords: ['room', 'jam', 'together', 'friends'],
    run: (_, arg) => (arg.trim() ? joinRoom(arg.trim()) : 'join whom?'),
  },
)

const POLL = 15_000
let watchers = 0
/** The open rooms, asked for every 15 s (`every`) while the page is visible and something shows them. */
export function useRooms(every = POLL): RoomView[] {
  const { niche } = useApp()
  useEffect(() => {
    // The first to look asks at once; each looks again at its own pace, unless another just did.
    if (!watchers++) asked = 0
    const ask = () => {
      if (document.visibilityState !== 'visible' || Date.now() - asked < every - 500) return
      asked = Date.now()
      niche.rooms().then(
        (r) => ((rooms = r.rooms), tell()),
        () => {}, // the last answer stands
      )
    }
    ask()
    const timer = setInterval(ask, every)
    document.addEventListener('visibilitychange', ask)
    return () => {
      watchers--
      clearInterval(timer)
      document.removeEventListener('visibilitychange', ask)
    }
  }, [niche, every])
  return useSyncExternalStore(subscribe, () => rooms)
}
let asked = 0

export function TogetherKeeper() {
  const now = useTogether()
  useEffect(
    () => () => {
      // Sign-out.
      rooms = []
      leaveRoom()
    },
    [],
  )
  return now?.role === 'host' ? <Host /> : now?.role === 'guest' ? <Guest key={now.host} host={now.host} /> : null
}

const REPORT = 3000
const ASK = 2000

const roomLink = (host: string) => `${location.origin}${location.pathname}#/join/${encodeURIComponent(host)}`

function Host() {
  const { client, niche, notify } = useApp()
  const p = usePlayer()
  const live = useRef(p)
  live.current = p
  const report = useRef(() => {})

  useEffect(() => {
    let open = true
    let busy = false
    let again = false
    let ack = 0
    let told = false
    let known: string[] = []
    report.current = async () => {
      if (busy) return void (again = true)
      const { current, audio, trackStart, playing, queue, index } = live.current
      if (!open || !audio) return
      if (!current) return leaveRoom() // the queue was cleared
      busy = true
      again = false
      try {
        const r = await niche.reportRoom({ song: current.id, position: Math.max(0, audio.currentTime - trackStart), playing, next: queue.slice(index + 1, index + 51).map((x) => x.id), ack })
        if (!open) return
        if (!told) {
          told = true
          const me = client.credentials.username
          notify('your room is open: others can join from “listening now”', 'info', { action: { label: 'copy link', run: () => void copy(roomLink(me)) } })
        }
        const came = r.guests.filter((g) => !known.includes(g))
        if (came.length) notify(`${names(came)} joined`)
        if (r.guests.join() !== known.join()) set({ role: 'host', guests: r.guests })
        known = r.guests
        const added = r.added.filter((a) => a.n > ack)
        if (added.length) {
          ack = added.at(-1)!.n
          const all = await loadSongs(client).catch(() => undefined)
          const songs = added.flatMap(({ id, by }) => {
            const song = all?.find((x) => x.id === id)
            return song ? [noted(song, { why: `${by} added this`, label: 'from the room' })] : []
          })
          if (open && songs.length) take(songs)
        }
      } catch (err) {
        // A dropped connection mends itself; a refusal, or a server that has no rooms yet, does not.
        const kind = (err as { kind?: string }).kind
        if (open && kind !== 'network' && kind !== 'rate-limit') {
          notify(`the room closed: ${(err as Error).message}`, 'error')
          leaveRoom()
        }
      } finally {
        busy = false
        if (again && open) report.current()
      }
    }
    /** After the song playing, behind what guests added before. */
    function take(songs: Song[]) {
      const q = live.current
      let at = q.index + 1
      while (q.queue[at] && noteOf(q.queue[at]!)?.label === 'from the room') at++
      if (at === q.index + 1) q.playNext(songs)
      else {
        q.enqueue(songs)
        songs.forEach((_, i) => at + i < q.queue.length + i && q.move(q.queue.length + i, at + i))
      }
      notify(songs.length > 1 ? `${songs.length} songs added from the room` : `${noteOf(songs[0]!)!.why!.replace('this', `“${songs[0]!.title}”`)}`)
    }
    const timer = setInterval(() => report.current(), REPORT)
    return () => {
      open = false
      clearInterval(timer)
      void niche.closeRoom().catch(() => {})
    }
  }, [client, niche, notify])

  // At once when something changes, so guests are not left on the old song until the next beat.
  const ahead = p.queue.slice(p.index + 1, p.index + 51).map((x) => x.id).join()
  useEffect(() => void report.current(), [p.current?.id, p.playing, ahead])
  useEffect(() => {
    const { audio } = p
    if (!audio) return
    const seeked = () => report.current()
    audio.addEventListener('seeked', seeked)
    return () => audio.removeEventListener('seeked', seeked)
  }, [p.audio])
  return null
}

function Guest({ host }: { host: string }) {
  const { client, niche, notify } = useApp()
  const p = usePlayer()
  const radio = useRadio()
  const live = useRef(p)
  live.current = p
  /** Entries this put in the queue; anything else is the guest's own doing. */
  const ours = useRef(new WeakSet<Song>())
  const here = useRef(false)
  /** Paused by the guest while the host plays on: theirs to end. */
  const held = useRef(false)
  const hostPlays = useRef(false)

  useEffect(() => {
    let open = true
    let first = true
    let timer: ReturnType<typeof setTimeout>
    /** Until then the host's queue may still lack what the guest just added. */
    let settling = 0
    let warned = false
    let guests = ''
    const byId = new Map<string, Song>()
    const own = (id: string) => {
      const song = byId.get(id)
      if (!song) return []
      const copy = noted(song, { label: `with ${host}` })
      ours.current.add(copy)
      return [copy]
    }
    stopRadio()

    async function ask() {
      const sent = performance.now()
      try {
        const room = await niche.followRoom(host)
        if (!open) return
        // The answer was on its way for about half of that.
        room.position += room.playing ? (performance.now() - sent) / 2000 : 0
        if (!byId.size || !byId.has(room.song)) for (const x of (await loadSongs(client)) ?? []) byId.set(x.id, x)
        if (!open) return
        if (room.guests.join() !== guests) {
          guests = room.guests.join()
          set({ role: 'guest', host, guests: room.guests })
        }
        act(room)
        if (first) {
          first = false
          notify(`listening with ${host}: what you queue goes to their queue`)
        }
      } catch (err) {
        if (!open) return
        const e = err as { kind?: string; code?: number; message: string }
        if (e.kind !== 'network' && e.kind !== 'rate-limit') {
          notify(e.code === 404 ? (first ? `${host} has no room open` : `${host} closed the room`) : e.message, e.code === 404 ? 'info' : 'error')
          return leaveRoom()
        }
      }
      if (open) timer = setTimeout(ask, ASK)
    }

    function act(room: RoomView) {
      const q = live.current
      hostPlays.current = room.playing
      // The host may have played on past the end of what this library knows.
      if (!byId.has(room.song)) return
      const ahead = q.queue.slice(q.index + 1)
      const mine = ahead.filter((x) => isManual(x) && !ours.current.has(x)).slice(0, 20)
      if (here.current && mine.length) {
        mine.forEach((x) => ours.current.add(x))
        settling = Date.now() + 8000
        Promise.all(mine.map((x) => niche.addToRoom(host, x.id))).catch((err: Error) => notify(err.message, 'error'))
      }
      const position = q.audio ? Math.max(0, q.audio.currentTime - q.trackStart) : 0
      // Only what this queued counts as following: before that, whatever plays is the guest's own.
      const song = here.current ? q.current?.id : undefined
      const step = follow(room, { song, next: ahead[0]?.id, position, duration: q.current?.duration ?? 0, playing: q.playing || q.buffering })
      if (step === 'load') {
        if (here.current && q.current && room.next.includes(q.current.id) && !warned) {
          warned = true
          notify(`${host} picks what plays; leave the room to go your own way`)
        }
        if (held.current) return
        if (q.shuffle) q.toggleShuffle()
        here.current = true
        q.playSongs([room.song, ...room.next].flatMap(own), 0, room.position)
        return
      }
      if (step === 'pause' && q.playing) q.toggle()
      if (held.current) return
      if (step === 'play') {
        q.seek(room.position)
        q.toggle()
      }
      if (step === 'seek' && !q.buffering) q.seek(room.position)
      // Near the change of songs the two queues are a song apart.
      if (q.current?.id !== room.song || Date.now() < settling) return
      const next = room.next.filter((id) => byId.has(id))
      if (ahead.map((x) => x.id).join() === next.join()) return
      q.clearAfter()
      if (next.length) q.enqueue(next.flatMap(own))
    }

    void ask()
    return () => {
      open = false
      clearTimeout(timer)
      void niche.leaveRoom(host).catch(() => {})
    }
  }, [client, niche, notify, host])

  // Playing something else, or a station, is leaving.
  const current = p.current
  useEffect(() => {
    if (!here.current) return
    if (radio || (current && !ours.current.has(current))) {
      notify(`you left ${host}’s room`)
      leaveRoom()
    }
  }, [current, radio])
  useEffect(() => {
    if (p.playing) held.current = false
    else if (here.current && hostPlays.current) held.current = true
  }, [p.playing])
  return null
}

/** The bar's button: opens a room, says how many are in it, and closes or leaves it. */
export function TogetherButton() {
  const now = useTogether()
  const label = !now ? 'Listen together' : now.role === 'host' ? 'Close your room' : `Leave ${now.host}’s room`
  return (
    <button className={cx('icon-button', s.together, now && 'is-on')} aria-label={label} title={label.toLowerCase()} onClick={() => (now ? leaveRoom() : startRoom())}>
      <I.Together />
      {!!now?.guests.length && <span className={s.togetherCount}>{now.guests.length + 1}</span>}
    </button>
  )
}

/** "together · your room · bob and kit ×" over the queue while in one. */
export function TogetherTag() {
  const { client } = useApp()
  const now = useTogether()
  const [copied, setCopied] = useState(false)
  if (!now) return null
  const me = client.credentials.username.toLowerCase()
  const others = now.role === 'host' ? now.guests : [now.host, ...now.guests.filter((g) => g !== me)]
  return (
    <div className={s.radio}>
      <span className={cx('label', s.radioLabel)}>together</span>
      <span className={s.radioName}>· {now.role === 'host' ? (others.length ? `with ${names(others)}` : 'nobody here yet') : `in ${now.host}’s room${others.length > 1 ? `, with ${names(others.slice(1))}` : ''}`}</span>
      <button
        className="chip"
        onClick={() => {
          void copy(roomLink(now.role === 'host' ? me : now.host))
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        }}
      >
        {copied ? 'copied' : 'copy link'}
      </button>
      <button className="icon-button" aria-label={now.role === 'host' ? 'Close your room' : 'Leave the room'} title={now.role === 'host' ? 'close your room' : 'leave the room'} onClick={leaveRoom}>
        <I.Close />
      </button>
    </div>
  )
}

/** #/join/<host>, from a link: one button, as a browser only plays sound after a click. */
export function JoinView() {
  const host = decodeURIComponent(useRoute()[1] ?? '').toLowerCase()
  const { client } = useApp()
  const now = useTogether()
  const list = useRooms(3000)
  const [looked, setLooked] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLooked(true), 1500)
    return () => clearTimeout(timer)
  }, [])
  const room = list.find((r) => r.host === host)
  const mine = host === client.credentials.username.toLowerCase()
  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle}>{host}’s room</h1>
          <p className={lib.pageSub}>{room ? (room.guests.length ? `with ${names(room.guests)}` : 'nobody else here yet') : '\u00a0'}</p>
        </div>
      </header>
      {mine ? (
        <p>this is your own room: send the link to someone else.</p>
      ) : now?.role === 'guest' && now.host === host ? (
        <button className="btn" onClick={leaveRoom}>
          leave the room
        </button>
      ) : room ? (
        <button className="btn btn-primary" onClick={() => (joinRoom(host), navigate('/now'))}>
          <I.Together /> listen with {host}
        </button>
      ) : (
        <Status loading={!looked} empty={looked ? `${host} has no room open right now. This page looks again by itself.` : undefined} />
      )}
    </section>
  )
}
