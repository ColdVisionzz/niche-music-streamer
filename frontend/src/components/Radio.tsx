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
import { artistKey, pickRadio, TUNES, type RadioSeed, type Tune } from '../lib/radio'
import { fuzzy } from '../lib/fuzzy'
import { SCENES } from '../lib/scenes'
import { getSkips, onSkip } from '../lib/skips'
import { tasteFor } from '../lib/taste'
import { isManual, noted } from '../lib/queueOrigin'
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
const own = (song: Song, why?: string) => {
  const copy = noted(song, { why })
  mine.add(copy)
  return copy
}
/** One of the station's own queue entries. */
export const isRadioSong = (song: Song) => mine.has(song)

/** Starts a station from a song, an album or an artist: the seed's songs play first. */
export const startRadio = (seed: RadioSeed) => void (seed.songs.length && set({ seed, n: ++started }))
/** A scene's own station (lib/scenes.ts), from what the library has of it. */
export const startScene = (scene: string) => set({ seed: { name: scene, songs: [], scene }, n: ++started })
/** A song on its own, from search or a list of plays: the radio follows it, or it would play over and over. */
export const playOne = (song: Song) => startRadio({ name: song.title, songs: [song] })
export const stopRadio = () => set(null)
commands.push(
  {
    id: 'radio',
    title: 'radio',
    keywords: ['station', 'more like this'],
    run: ({ player: p }) => (p.current ? startRadio({ name: p.current.title, songs: [p.current] }) : 'nothing is playing'),
  },
  {
    id: 'radio-scene',
    title: 'radio scene',
    args: '<hyperpop|hexd|indie rap|…>',
    keywords: ['station', 'genre', 'style', 'preset'],
    run: (_, arg) => {
      const q = artistKey(arg)
      const best = SCENES.flatMap(({ name }) => {
        const m = fuzzy(q, name)
        return m ? [{ name, score: m.score + (name === q ? 100 : 0) }] : []
      }).sort((a, b) => b.score - a.score)[0]
      if (!best) return `no scene like “${arg.trim()}”: try ${SCENES.slice(0, 5).map((x) => x.name).join(', ')}`
      startScene(best.name)
    },
  },
  { id: 'radio-stop', title: 'radio stop', keywords: ['station'], run: () => stopRadio() },
)
// Clearing the queue ends the station; else the keeper would fill it straight back up.
const clear = commands.find((c) => c.id === 'clear-queue')
if (clear) {
  const run = clear.run
  clear.run = (ctx, arg) => (stopRadio(), run(ctx, arg))
}
// How far a station strays from what you know: kept, so the next one starts there.
const TUNE_KEY = 'niche.radioTune'
const isTune = (x: string | null): x is Tune => !!x && Object.hasOwn(TUNES, x)
const savedTune = localStorage.getItem(TUNE_KEY)
let tune: Tune = isTune(savedTune) ? savedTune : 'balanced'
const useTune = () => useSyncExternalStore((cb) => (subscribers.add(cb), () => void subscribers.delete(cb)), () => tune)
export function setTune(next: Tune) {
  tune = next
  localStorage.setItem(TUNE_KEY, next)
  subscribers.forEach((cb) => cb())
}
commands.push({
  id: 'radio-tune',
  title: 'radio tune',
  args: `<${Object.keys(TUNES).join('|')}>`,
  keywords: ['station', 'discovery', 'familiar', 'new'],
  run: (_, arg) => {
    const a = arg.trim().toLowerCase()
    if (!isTune(a)) return `radio tune takes ${Object.keys(TUNES).join(', ')}`
    setTune(a)
  },
})
/** The station playing now, if any. */
export const useRadio = () => useSyncExternalStore((cb) => (subscribers.add(cb), () => void subscribers.delete(cb)), () => station)

export function RadioKeeper() {
  const current = useRadio()
  useEffect(() => stopRadio, []) // sign-out
  return current ? <Station key={current.n} seed={current.seed} /> : null
}

function Station({ seed }: { seed: RadioSeed }) {
  const { client, notify } = useApp()
  const p = usePlayer()
  const tuned = useTune()
  const { songs, error: failed } = useAllSongs()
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
  const pick = (queue: Song[], count: number) => {
    if (!ready) return []
    const why = new Map<string, string>()
    const skips = getSkips(client.credentials.username)
    return pickRadio({ seed, songs, albums: meta, rows: rows ?? [], taste: tasteFor(albums, songs, rows), playsOf, ratingOf: (id) => ratings?.[id]?.rating ?? 0, queue, similar, count, tune, skips, why, now: Date.now() / 1000, rng: Math.random }).map((s) => own(s, why.get(s.id)))
  }

  // Navidrome's similar songs feed the top-ups; the start never waits on them (Last.fm can be slow).
  useEffect(() => {
    const id = seed.songs[0]?.artistId
    if (id) void client.getSimilarSongs2(id).then(setSimilar)
  }, [client, seed])

  const begun = useRef(false)
  // A scene opens with a pick, so it waits for the library.
  useEffect(() => {
    if (seed.songs.length || begun.current) return
    if (!ready) {
      if (failed && !songs) notify(`couldn't load the songs: ${failed.message}`, 'error'), stopRadio()
      return
    }
    begun.current = true
    const picks = pick([], FIRST)
    if (!picks.length) return notify(`nothing of ${seed.name} in the library`, 'error'), stopRadio()
    filled.current = true
    head.current = picks[0]
    p.playSongs(picks, 0)
  }, [ready, failed])

  // Start. While the library or the history is still loading, the seed plays alone and the
  // first top-up brings the picks.
  // with shuffle on, playSongs reshuffles the picks and so loosens the artist cap; top-ups stay in order.
  // A station from the song playing lets it play on: the tracks after it make way for the station.
  useEffect(() => {
    if (!seed.songs.length) return
    // One that has played out starts again.
    const keep = p.current?.id === seed.songs[0]!.id && !p.audio?.ended ? p.current : undefined
    const first = keep ? [keep, ...seed.songs.slice(1).map((s) => own(s))] : seed.songs.map((s) => own(s))
    const picks = pick(first, FIRST)
    filled.current = picks.length > 0
    if (keep) {
      const rest = [...first.slice(1), ...picks]
      const queued = p.queue.slice(p.index + 1).filter(isManual)
      kept.current = keep
      head.current = rest[0] ?? keep
      p.clearAfter()
      p.enqueue([...queued, ...rest])
      if (!p.playing) p.toggle()
    } else {
      head.current = first[0]
      p.playSongs([...first, ...picks], 0, seed.at)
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

  /**
   * Picks the station's upcoming songs afresh: another tuning, or a skip that says something about
   * them. The next song stays, as it is loaded already, and so does what the listener queued.
   */
  function repick() {
    if (!live.current || !filled.current) return
    const ahead = p.queue.slice(p.index + 1)
    const stay = ahead.filter((x, i) => i === 0 || !mine.has(x))
    const n = ahead.length - stay.length
    const more = n ? pick([...p.queue.slice(0, p.index + 1), ...stay], n) : []
    if (!more.length) return
    toppedAt.current = -1
    p.clearAfter()
    p.enqueue([...stay, ...more])
  }
  const again = useRef(repick)
  again.current = repick
  const was = useRef(tuned)
  useEffect(() => {
    if (was.current === tuned) return
    was.current = tuned
    again.current()
  }, [tuned])
  // After the skip has moved the queue on: a render later.
  useEffect(() => onSkip((song) => void (mine.has(song) && setTimeout(() => again.current(), 300))), [])

  return null
}

const TUNE_TIPS: Record<Tune, string> = { familiar: 'mostly songs you play', balanced: 'songs you play, and a few you never have', new: 'mostly songs you never played' }

/** "radio · seed ×" over the Now Playing queue, while a station is on, and how it is tuned. */
export function RadioTag() {
  const current = useRadio()
  const tuned = useTune()
  if (!current) return null
  return (
    <div className={s.radio}>
      <span className={cx('label', s.radioLabel)}>radio</span>
      <span className={s.radioName}>· {current.seed.name}</span>
      <div className={s.tune} role="group" aria-label="Tune the radio">
        {(Object.keys(TUNES) as Tune[]).map((t) => (
          <button key={t} aria-pressed={tuned === t} title={TUNE_TIPS[t]} onClick={() => setTune(t)}>
            {t}
          </button>
        ))}
      </div>
      <button className="icon-button" aria-label="Stop the radio" title="stop the radio" onClick={stopRadio}>
        <I.Close />
      </button>
    </div>
  )
}
