// A journey from the song playing to another artist (lib/journey.ts). `startJourney` from anywhere;
// the keeper, mounted once in App.tsx, has the library and the history to find the way with.
import { useEffect, useMemo, useState } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { latestPlayer } from '../player/persist'
import { loadedAlbums, useLibrary } from '../lib/library'
import { useAllSongs } from '../lib/songs'
import { usePlayHistory } from '../lib/scrobbles'
import { useTrackPlays } from '../lib/playcounts'
import { artistKey } from '../lib/radio'
import { tasteFor } from '../lib/taste'
import { getSkips, skipPenalty } from '../lib/skips'
import { journey } from '../lib/journey'
import { noted } from '../lib/queueOrigin'
import { commands } from '../lib/commands'
import { fuzzy } from '../lib/fuzzy'
import { stopRadio } from './Radio'

export interface Destination {
  artist: string
  /** End on this very song. */
  song?: Song
}

let request: ((to: Destination) => void) | undefined
export const startJourney = (to: Destination) => request?.(to)

commands.push({
  id: 'journey',
  title: 'journey',
  args: '<artist>',
  keywords: ['path', 'bridge', 'adventure', 'to'],
  run: ({ player: p }, arg) => {
    if (!p.current) return 'nothing is playing: a journey starts from a song'
    const q = arg.trim().replace(/^to\s+/i, '')
    let best: { name: string; score: number } | undefined
    for (const name of new Set(loadedAlbums()?.map((a) => a.artist))) {
      const m = fuzzy(q, name)
      // A whole name beats a longer one that has it inside.
      const score = m && m.score + (artistKey(name) === artistKey(q) ? 100 : 0)
      if (m && score! > (best?.score ?? -Infinity)) best = { name, score: score! }
    }
    if (!best) return `no artist like “${q}” in the library`
    if (artistKey(best.name) === artistKey(p.current.artist)) return `you are there: ${best.name} is playing`
    startJourney({ artist: best.name })
  },
})

export function JourneyKeeper() {
  const [to, setTo] = useState<Destination>()
  useEffect(() => {
    request = setTo
    return () => void (request = undefined)
  }, [])
  return to ? <Way key={`${to.artist}\0${to.song?.id}`} to={to} done={() => setTo(undefined)} /> : null
}

/** Finds one way and queues it; mounted only while it does. */
function Way({ to, done }: { to: Destination; done: () => void }) {
  const { client, notify } = useApp()
  const p = usePlayer()
  const { songs, error } = useAllSongs()
  const { albums } = useLibrary()
  const history = usePlayHistory()
  const playsOf = useTrackPlays()
  const meta = useMemo(() => new Map(albums?.map((a) => [a.id, a])), [albums])
  const ready = !!songs && !!albums && (!!history.error || (!!history.rows && !!playsOf))
  useEffect(() => {
    if (!ready && !error) return
    done()
    if (!ready) return notify(`couldn't load the songs: ${error!.message}`, 'error')
    if (!p.current) return
    const now = Date.now() / 1000
    const taste = tasteFor(albums, songs, history.rows)
    const steps = journey({
      from: p.current,
      to,
      songs,
      albums: meta,
      affinity: taste.near,
      bond: taste.bond,
      playsOf: playsOf ?? (() => 0),
      penalty: skipPenalty(getSkips(client.credentials.username), now),
      rng: Math.random,
    })
    if (!steps) return notify(`no way found from ${p.current.artist} to ${to.artist}: nothing in the tags or your history leads there`, 'error')
    // What was up next makes way; undo puts it back.
    const tail = p.queue.slice(p.index + 1)
    const from = p.current
    stopRadio()
    p.clearAfter()
    p.enqueue(steps.map(({ song, why }) => noted(song, { why, label: `journey · ${from.artist} to ${to.artist}` })))
    notify(`${from.artist} to ${to.artist} in ${steps.length} ${steps.length === 1 ? 'song' : 'songs'}`, 'info', {
      action: {
        label: 'undo',
        run: () => {
          const q = latestPlayer() ?? p
          q.clearAfter()
          if (tail.length) q.enqueue(tail)
        },
      },
    })
  }, [ready, error])
  return null
}
