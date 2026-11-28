import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { SubsonicError, type Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { extractAccent } from '../lib/color'
import { lastMark, mark, measure } from '../lib/perf'
import { ScrobbleTracker } from './scrobble'

export type Repeat = 'off' | 'all' | 'one'

interface QueueState {
  queue: Song[]
  index: number
  /** Queue order before shuffle was turned on, so turning it off restores it. */
  original: Song[] | null
  /** Bumped on every request to (re)load the current track, even if it is the same song. */
  loadId: number
}

export interface Player {
  audio: HTMLAudioElement | null
  current: Song | undefined
  queue: Song[]
  index: number
  playing: boolean
  buffering: boolean
  shuffle: boolean
  repeat: Repeat
  volume: number
  playList: (songs: Song[], start?: number) => void
  playAt: (index: number) => void
  toggle: () => void
  next: () => void
  previous: () => void
  seek: (seconds: number) => void
  seekBy: (delta: number) => void
  setVolume: (v: number) => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  enqueue: (songs: Song[]) => void
  playNext: (songs: Song[]) => void
  removeAt: (index: number) => void
}

const PlayerContext = createContext<Player | null>(null)

export function usePlayer() {
  const p = useContext(PlayerContext)
  if (!p) throw new Error('usePlayer outside PlayerProvider')
  return p
}

/** Current position, read straight from the audio element so only subscribers re-render. */
export function usePlaybackTime(): { position: number; duration: number } {
  const { audio, current } = usePlayer()
  const position = useSyncExternalStore(
    (cb) => {
      if (!audio) return () => {}
      const events = ['timeupdate', 'seeking', 'emptied', 'loadedmetadata']
      events.forEach((e) => audio.addEventListener(e, cb))
      return () => events.forEach((e) => audio.removeEventListener(e, cb))
    },
    () => audio?.currentTime ?? 0,
  )
  return { position, duration: current?.duration || audio?.duration || 0 }
}

function shuffled<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

function storedVolume() {
  const v = Number(localStorage.getItem('niche.volume'))
  return Number.isFinite(v) && localStorage.getItem('niche.volume') !== null ? Math.min(1, Math.max(0, v)) : 0.8
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { client, notify } = useApp()
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null)
  const [q, setQ] = useState<QueueState>({ queue: [], index: -1, original: null, loadId: 0 })
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<Repeat>('off')
  const [volume, setVolumeState] = useState(storedVolume)

  const current = q.queue[q.index]
  // Audio event handlers read the latest state through this ref.
  const latest = useRef({ q, repeat, shuffle, current })
  latest.current = { q, repeat, shuffle, current }

  const started = useRef(false)
  const errorStreak = useRef(0)
  const resumeAt = useRef<number | null>(null)
  // Perf marks run from a new src until its first `playing`, not on resume after a pause.
  const timing = useRef(false)
  const tracker = useMemo(
    () => new ScrobbleTracker((id, submission, startedAt) => {
      client.scrobble(id, submission, submission ? startedAt : undefined).catch(() => {
        /* a missed scrobble is not worth interrupting playback */
      })
    }),
    [client],
  )

  // Load the current track whenever a (re)load is requested.
  useEffect(() => {
    const song = latest.current.current
    if (!audio || !song) return
    // A resume after a dropped stream is the same play, not a new one.
    if (resumeAt.current === null) started.current = false
    timing.current = true
    mark('play:src')
    audio.src = client.streamUrl(song.id)
    audio.play().catch(() => {
      /* autoplay refused or load error; the error handler reports real failures */
    })
  }, [audio, client, q.loadId])

  useEffect(() => {
    if (audio) audio.volume = volume
    localStorage.setItem('niche.volume', String(volume))
  }, [audio, volume])

  const load = useCallback((queue: Song[], index: number, original: Song[] | null) => {
    setQ((s) => ({ queue, index, original, loadId: s.loadId + 1 }))
  }, [])

  const playAt = useCallback((index: number) => setQ((s) => ({ ...s, index, loadId: s.loadId + 1 })), [])

  const playList = useCallback(
    (songs: Song[], start = 0) => {
      if (!songs.length) return
      mark('play:request')
      errorStreak.current = 0
      if (latest.current.shuffle) {
        const first = songs[start]!
        load([first, ...shuffled(songs.filter((_, i) => i !== start))], 0, songs)
      } else load(songs, start, null)
    },
    [load],
  )

  const next = useCallback(
    (auto = false) => {
      const { q, repeat } = latest.current
      if (!auto) mark('play:request')
      if (q.index < q.queue.length - 1) playAt(q.index + 1)
      else if (repeat === 'all' && q.queue.length) playAt(0)
      else if (auto) audio?.pause()
    },
    [audio, playAt],
  )

  const seek = useCallback(
    (t: number) => {
      if (audio && Number.isFinite(t)) audio.currentTime = Math.max(0, Math.min(t, audio.duration || t))
    },
    [audio],
  )

  const previous = useCallback(() => {
    const { q } = latest.current
    mark('play:request')
    if ((audio?.currentTime ?? 0) > 3 || q.index <= 0) seek(0)
    else playAt(q.index - 1)
  }, [audio, seek, playAt])

  const toggle = useCallback(() => {
    if (!audio || !latest.current.current) return
    if (audio.error) {
      // The stream died (e.g. network drop). Reload it and continue where it stopped.
      resumeAt.current = audio.currentTime
      playAt(latest.current.q.index)
    } else if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  }, [audio, playAt])

  const enqueue = useCallback(
    (songs: Song[]) => {
      if (!latest.current.q.queue.length) return playList(songs)
      setQ((s) => ({ ...s, queue: [...s.queue, ...songs], original: s.original && [...s.original, ...songs] }))
    },
    [playList],
  )

  const playNext = useCallback(
    (songs: Song[]) => {
      if (!latest.current.q.queue.length) return playList(songs)
      setQ((s) => {
        const queue = [...s.queue]
        queue.splice(s.index + 1, 0, ...songs)
        return { ...s, queue, original: s.original && [...s.original, ...songs] }
      })
    },
    [playList],
  )

  const removeAt = useCallback((i: number) => {
    setQ((s) => {
      if (i === s.index) return s
      const removed = s.queue[i]
      const queue = s.queue.filter((_, j) => j !== i)
      let original = s.original
      if (original && removed) {
        const at = original.findIndex((x) => x.id === removed.id)
        original = original.filter((_, j) => j !== at)
      }
      return { ...s, queue, original, index: i < s.index ? s.index - 1 : s.index }
    })
  }, [])

  const toggleShuffle = useCallback(() => {
    setShuffle((on) => {
      setQ((s) => {
        const cur = s.queue[s.index]
        if (!cur) return s
        if (!on) {
          const rest = s.queue.filter((_, i) => i !== s.index)
          return { ...s, queue: [cur, ...shuffled(rest)], index: 0, original: s.queue }
        }
        const queue = s.original ?? s.queue
        return { ...s, queue, original: null, index: Math.max(0, queue.findIndex((x) => x.id === cur.id)) }
      })
      return !on
    })
  }, [])

  const cycleRepeat = useCallback(() => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')), [])
  const setVolume = useCallback((v: number) => setVolumeState(Math.min(1, Math.max(0, Math.round(v * 100) / 100))), [])
  const seekBy = useCallback((d: number) => audio && seek(audio.currentTime + d), [audio, seek])

  async function handleError() {
    const song = latest.current.current
    if (!song || !audio?.error) return
    errorStreak.current++
    try {
      // Find out why: if the server is fine, the file itself is the problem.
      await client.checkServer()
    } catch (err) {
      if (err instanceof SubsonicError && err.kind === 'network')
        notify('Connection lost. Press play to resume when you are back online.', 'error')
      return // auth failures sign the user out via the client
    }
    if (errorStreak.current >= 3) {
      notify('Several tracks in a row failed to play. Playback stopped.', 'error')
      return
    }
    notify(`Couldn’t play “${song.title}”. Skipping to the next track.`, 'error')
    next(true)
  }

  // Media Session: OS media keys, lock screen and notification controls.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    if (!current) {
      ms.metadata = null
      return
    }
    ms.metadata = new MediaMetadata({
      title: current.title,
      artist: current.artist,
      album: current.album,
      artwork: [128, 256, 512].map((size) => ({
        src: new URL(client.coverArtUrl(current.coverArt, size) ?? '/favicon.svg', location.href).href,
        sizes: `${size}x${size}`,
      })),
    })
  }, [client, current])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => toggle()],
      ['pause', () => audio?.pause()],
      ['previoustrack', () => previous()],
      ['nexttrack', () => next()],
      ['seekto', (d) => d.seekTime !== undefined && seek(d.seekTime)],
      ['seekbackward', (d) => seekBy(-(d.seekOffset ?? 10))],
      ['seekforward', (d) => seekBy(d.seekOffset ?? 10)],
    ]
    for (const [action, handler] of handlers) {
      try {
        ms.setActionHandler(action, handler)
      } catch {
        /* action not supported by this browser */
      }
    }
  }, [audio, toggle, previous, next, seek, seekBy])

  function updatePositionState() {
    if (!audio || !('mediaSession' in navigator) || !Number.isFinite(audio.duration)) return
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        position: Math.min(audio.currentTime, audio.duration),
        playbackRate: audio.playbackRate,
      })
    } catch {
      /* ignore transient invalid states */
    }
  }

  // Accent color follows the current cover.
  useEffect(() => {
    const url = client.coverArtUrl(current?.coverArt, 64)
    if (!url) return
    let live = true
    extractAccent(url)
      .then((color) => live && document.documentElement.style.setProperty('--accent', color))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [client, current?.coverArt])

  const value: Player = {
    audio,
    current,
    queue: q.queue,
    index: q.index,
    playing,
    buffering,
    shuffle,
    repeat,
    volume,
    playList,
    playAt: (i) => {
      mark('play:request')
      playAt(i)
    },
    toggle,
    next: () => next(),
    previous,
    seek,
    seekBy,
    setVolume,
    toggleShuffle,
    cycleRepeat,
    enqueue,
    playNext,
    removeAt,
  }

  return (
    <PlayerContext.Provider value={value}>
      {children}
      <audio
        ref={setAudio}
        preload="auto"
        onPlay={() => {
          setPlaying(true)
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
        }}
        onPause={() => {
          setPlaying(false)
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
        }}
        onWaiting={() => setBuffering(true)}
        onLoadStart={() => {
          if (!timing.current) return
          mark('play:loadstart')
          measure('play: src → loadstart', 'play:src')
        }}
        onCanPlay={() => {
          if (!timing.current) return
          mark('play:canplay')
          measure('play: loadedmetadata → canplay', 'play:loadedmetadata')
        }}
        onPlaying={() => {
          setBuffering(false)
          if (timing.current) {
            timing.current = false
            measure('play: canplay → playing', 'play:canplay')
            // Auto-advance after `ended` is the track-to-track gap; anything else is a user request.
            if (lastMark('play:ended') > lastMark('play:request')) measure('play: ended → next playing (gap)', 'play:ended')
            else measure('play: request → playing', 'play:request')
          }
          errorStreak.current = 0
          const song = latest.current.current
          if (!started.current && song) {
            started.current = true
            tracker.start(song.id, song.duration)
          }
        }}
        onLoadedMetadata={() => {
          if (timing.current) {
            mark('play:loadedmetadata')
            measure('play: src → loadedmetadata', 'play:src')
          }
          if (resumeAt.current !== null && audio) audio.currentTime = resumeAt.current
          resumeAt.current = null
          updatePositionState()
        }}
        onTimeUpdate={() => {
          if (audio) tracker.progress(audio.currentTime)
          updatePositionState()
        }}
        onSeeking={() => tracker.seeked()}
        onEnded={() => {
          mark('play:ended')
          if (latest.current.repeat === 'one') playAt(latest.current.q.index)
          else next(true)
        }}
        onError={() => {
          setBuffering(false)
          void handleError()
        }}
      />
    </PlayerContext.Provider>
  )
}
