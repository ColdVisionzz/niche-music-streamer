// The radio session. `startRadio(seed)` from anywhere; the keeper, mounted once
// in App.tsx, plays the seed and the first picks, then tops the queue up while it is on.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { useAllSongs } from '../lib/songs'
import { usePlayHistory } from '../lib/scrobbles'
import { useTrackPlays } from '../lib/playcounts'
import { ratingsStore } from '../lib/ratings'
import { pickRadio, type RadioSeed } from '../lib/radio'
import { cx } from '../lib/format'
import { commands } from '../lib/commands'
import * as I from './Icons'
import s from './Player.module.css'

const FIRST = 25
const MORE = 10
/** Top up when this many tracks are left, counting the one playing, so the preload already sees the next. */
const LEFT = 3

let station: { seed: RadioSeed; n: number } | null = null
let started = 0
const subscribers = new Set<() => void>()
const set = (next: typeof station) => {
  station = next
  subscribers.forEach((cb) => cb())
}
// The radio's own queue entries are copies, so "the queue holds none of them" means other music replaced it.
const mine = new WeakSet<Song>()
const own = (song: Song) => {
  const copy = { ...song }
  mine.add(copy)
  return copy
}

/** Starts a station from a song, an album or an artist: the seed's songs play first. */
export const startRadio = (seed: RadioSeed) => void (seed.songs.length && set({ seed, n: ++started }))
export const stopRadio = () => set(null)
commands.push(
  {
    id: 'radio',
    title: 'radio',
    keywords: ['station', 'more like this'],
    run: ({ player: p }) => (p.current ? startRadio({ name: p.current.title, songs: [p.current] }) : 'nothing is playing'),
  },
  { id: 'radio-stop', title: 'radio stop', keywords: ['station'], run: () => stopRadio() },
)
// Clearing the queue ends the station; else the keeper would fill it straight back up.
const clear = commands.find((c) => c.id === 'clear-queue')
if (clear) {
  const run = clear.run
  clear.run = (ctx, arg) => (stopRadio(), run(ctx, arg))
}
/** The station playing now, if any. */
export const useRadio = () => useSyncExternalStore((cb) => (subscribers.add(cb), () => void subscribers.delete(cb)), () => station)

export function RadioKeeper() {
  const current = useRadio()
  useEffect(() => stopRadio, []) // sign-out
  return current ? <Station key={current.n} seed={current.seed} /> : null
}

function Station({ seed }: { seed: RadioSeed }) {
  const { client } = useApp()
  const p = usePlayer()
  const { songs } = useAllSongs()
  const { albums } = useLibrary()
  const { rows, error } = usePlayHistory()
  const playsOf = useTrackPlays()
  const ratings = ratingsStore.use().albums
  const meta = useMemo(() => new Map(albums?.map((a) => [a.id, a])), [albums])
  const [similar, setSimilar] = useState<Song[]>()
  /** The first song of the start, and whether playSongs has landed it in the queue. */
  const head = useRef<Song>(undefined)
  /** The track that was playing when the station started from it: the station's, while it plays. */
  const kept = useRef<Song>(undefined)
  const live = useRef(false)
  const filled = useRef(false)
  const toppedAt = useRef(-1)

  const ready = songs && albums && playsOf && (rows || error)
  const pick = (queue: Song[], count: number) =>
    ready
      ? pickRadio({ seed, songs, albums: meta, rows: rows ?? [], playsOf, ratingOf: (id) => ratings?.[id]?.rating ?? 0, queue, similar, count, now: Date.now() / 1000, rng: Math.random }).map(own)
      : []

  // Navidrome's similar songs feed the top-ups; the start never waits on them (Last.fm can be slow).
  useEffect(() => {
    const id = seed.songs[0]!.artistId
    if (id) void client.getSimilarSongs2(id).then(setSimilar)
  }, [client, seed])

  // Start. While the library or the history is still loading, the seed plays alone and the
  // first top-up brings the picks.
  // with shuffle on, playSongs reshuffles the picks and so loosens the artist cap; top-ups stay in order.
  // A station from the song playing lets it play on: the tracks after it make way for the station.
  useEffect(() => {
    const keep = p.current?.id === seed.songs[0]!.id ? p.current : undefined
    const first = keep ? [keep, ...seed.songs.slice(1).map(own)] : seed.songs.map(own)
    const picks = pick(first, FIRST)
    filled.current = picks.length > 0
    if (keep) {
      const rest = [...first.slice(1), ...picks]
      kept.current = keep
      head.current = rest[0] ?? keep
      // one removeAt per track, each filtering the whole queue: O(n²) after a long list (a
      // whole songs page). A player call that drops everything after the current track fixes it.
      for (let i = p.queue.length - 1; i > p.index; i--) p.removeAt(i)
      p.enqueue(rest)
    } else {
      head.current = first[0]
      p.playSongs([...first, ...picks])
    }
  }, [])

  useEffect(() => {
    if (!live.current) live.current = p.queue.includes(head.current!)
    // The kept track is no copy (it may be in a list the listener plays next), so it counts only while it plays.
    else if (!p.queue.some((x) => mine.has(x)) && p.current !== kept.current) return void stopRadio()
    if (!live.current || !ready || p.queue.length - p.index > LEFT || toppedAt.current === p.queue.length) return
    const more = pick(p.queue, filled.current ? MORE : FIRST)
    if (!more.length) return
    toppedAt.current = p.queue.length
    filled.current = true
    p.enqueue(more)
  }, [p.queue, p.index, ready])

  return null
}

/** "radio · seed ×" over the Now Playing queue, while a station is on. */
export function RadioTag() {
  const current = useRadio()
  if (!current) return null
  return (
    <p className={s.radio}>
      <span className={cx('label', s.radioLabel)}>radio</span>
      <span className={s.radioName}>· {current.seed.name}</span>
      <button className="icon-button" aria-label="Stop the radio" onClick={stopRadio}>
        <I.Close />
      </button>
    </p>
  )
}
