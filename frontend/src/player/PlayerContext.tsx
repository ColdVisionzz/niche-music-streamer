import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type SyntheticEvent } from 'react'
import { SubsonicError, type Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { applyTheme, themeFromCover } from '../lib/theme'
import { lastMark, mark, measure } from '../lib/perf'
import { shuffled } from '../lib/sort'
import { addPlayToHistory } from '../lib/scrobbles'
import { coverPx, GRID_COVER, largePx } from '../components/Cover'
import { setAudioLoading, useSongCover } from '../lib/library'
import { connectAudio } from './analyser'
import { moveInQueue } from './queue'
import { nextIndex, prevIndex, shouldPreload } from './schedule'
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
  /** The element that is playing now. It changes when the preloaded next track takes over. */
  audio: HTMLAudioElement | null
  current: Song | undefined
  queue: Song[]
  index: number
  playing: boolean
  buffering: boolean
  shuffle: boolean
  repeat: Repeat
  volume: number
  playSongs: (songs: Song[], start?: number) => void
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
  /** Moves a queue entry; the current track keeps playing. The standby element follows the new next track. */
  move: (from: number, to: number) => void
  /** Fetches the start of a song into the standby element, so playing it starts at once. Nothing while music plays. */
  warm: (song: Song) => void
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

function storedVolume() {
  const v = Number(localStorage.getItem('niche.volume'))
  return Number.isFinite(v) && localStorage.getItem('niche.volume') !== null ? Math.min(1, Math.max(0, v)) : 0.8
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { client, niche, notify } = useApp()
  // Two elements: the active one plays, the standby one buffers the next track, and they
  // swap roles when it starts. `slot` is read by event handlers, which can
  // fire between a swap and the re-render that follows it.
  const [el0, setEl0] = useState<HTMLAudioElement | null>(null)
  const [el1, setEl1] = useState<HTMLAudioElement | null>(null)
  const [activeSlot, setActiveSlot] = useState(0)
  const slot = useRef(0)
  const audio = activeSlot === 0 ? el0 : el1
  const standby = activeSlot === 0 ? el1 : el0
  /** Song id of the active track once it has started playing; gates the preload. */
  const [startedId, setStartedId] = useState<string>()
  /** The active track has buffered enough for the next one to start downloading (shouldPreload). */
  const [activeSettled, setActiveSettled] = useState(false)
  const suspended = useRef(false)
  const playingAt = useRef(0)
  const [q, setQ] = useState<QueueState>({ queue: [], index: -1, original: null, loadId: 0 })
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<Repeat>('all')
  const [volume, setVolumeState] = useState(storedVolume)

  const current = q.queue[q.index]
  // Audio event handlers read the latest state through this ref.
  const latest = useRef({ q, repeat, shuffle, current, playing })
  latest.current = { q, repeat, shuffle, current, playing }

  const started = useRef(false)
  const errorStreak = useRef(0)
  const resumeAt = useRef<number | null>(null)
  // Perf marks run from a new src until its first `playing`, not on resume after a pause.
  const timing = useRef(false)
  const tracker = useMemo(
    () => new ScrobbleTracker((id, submission, startedAt) => {
      const song = latest.current.q.queue.find((x) => x.id === id)
      // Navidrome counts the play and forwards it to Last.fm; a missed scrobble is not worth
      // interrupting playback.
      client.scrobble(id, submission, submission ? startedAt : undefined).catch(() => {})
      // Our own history, whether or not Navidrome took it.
      if (!submission || !song) return
      const play = { uts: Math.floor(startedAt / 1000), artist: song.artist, album: song.album, track: song.title }
      niche.addPlay(play).then(
        () => addPlayToHistory(play, client.credentials.username),
        () => {},
      )
    }),
    [client, niche],
  )

  // Start the current track whenever a (re)load is requested.
  useEffect(() => {
    const song = latest.current.current
    const active = slot.current === 0 ? el0 : el1
    const spare = slot.current === 0 ? el1 : el0
    if (!active || !spare || !song) return
    // A resume after a dropped stream is the same play, not a new one.
    const resuming = resumeAt.current !== null
    if (!resuming) started.current = false
    suspended.current = false
    setActiveSettled(false)
    timing.current = true
    mark('play:src')
    setAudioLoading(true)
    // A warmed spare (`warm`) loads metadata only; whatever plays or preloads now loads in full.
    active.preload = spare.preload = 'auto'
    const play = (el: HTMLAudioElement) =>
      el.play().catch((err: unknown) => {
        // Autoplay refused: no `playing` or `pause` follows, so let the cover warm-up go on.
        if (err instanceof DOMException && err.name === 'NotAllowedError') setAudioLoading(false)
        /* a load error: the error handler reports real failures */
      })
    // With the screen locked, Firefox on Android may never start the standby element: silence,
    // no error, no request. The element that was already playing can take a new src, so in the
    // background the swap gives way to a fresh load (a gap, not a stop).
    if (!resuming && document.visibilityState !== 'hidden' && spare.dataset.songId === song.id && !spare.error) {
      // Already buffered in the standby element: swap roles instead of a new request.
      active.pause()
      if (spare.currentTime) spare.currentTime = 0
      slot.current = 1 - slot.current
      setActiveSlot(slot.current)
      spare.play().catch((err: unknown) => {
        // Some browsers (iOS Safari) only let an element play that a gesture started once.
        // Fall back to the element that is allowed: a gap, never silence.
        if (!(err instanceof DOMException && err.name === 'NotAllowedError') || latest.current.current?.id !== song.id) return
        slot.current = 1 - slot.current
        setActiveSlot(slot.current)
        active.dataset.songId = song.id
        active.src = niche.streamUrl(song.id)
        void play(active)
      })
    } else if (!resuming && active.dataset.songId === song.id && !active.error) {
      // The same track again (repeat-one, or picked again): rewind, no new request.
      active.currentTime = 0
      void play(active)
    } else {
      // Stop a preload that no longer helps, so it doesn't compete with this start for bandwidth.
      delete spare.dataset.songId
      spare.removeAttribute('src')
      spare.load()
      active.dataset.songId = song.id
      active.src = niche.streamUrl(song.id)
      void play(active)
    }
  }, [el0, el1, niche, q.loadId])

  // Once the current track is playing and has buffered enough (shouldPreload), buffer the one
  // that follows it in the standby element, so the preload doesn't compete with the current track.
  const upcoming = nextIndex(q.queue.length, q.index, repeat, true)
  const upcomingId = upcoming === null ? undefined : q.queue[upcoming]?.id
  const upcomingCover = useSongCover(upcoming === null ? undefined : q.queue[upcoming])
  const currentCover = useSongCover(current)
  useEffect(() => {
    if (!standby || !current || startedId !== current.id || !activeSettled) return
    // Hidden, the next start is a fresh load (above), so a preload would only double the traffic.
    if (document.visibilityState === 'hidden') return
    // Nothing next, or repeat-one, which rewinds the active element instead.
    if (!upcomingId || upcomingId === current.id) return
    if (standby.dataset.songId === upcomingId && !standby.error) return
    standby.preload = 'auto'
    standby.dataset.songId = upcomingId
    standby.src = niche.streamUrl(upcomingId)
    // `playing`: a warm (below) may have taken the standby while paused; re-target on resume.
  }, [niche, standby, current, startedId, activeSettled, upcomingId, playing])

  // Opening an album warms its first track in the spare element. Only while
  // nothing plays, so it never competes with music. `metadata` fetches the start of the file,
  // not the whole track; the start effect's swap path then plays it with no new request.
  const warm = useCallback(
    (song: Song) => {
      const active = slot.current === 0 ? el0 : el1
      const spare = slot.current === 0 ? el1 : el0
      if (latest.current.playing || !spare || (spare.dataset.songId === song.id && !spare.error)) return
      // Paused on this very song: the active element has it, and the rewind path will reuse it.
      if (active?.dataset.songId === song.id && !active.error) return
      spare.preload = 'metadata'
      spare.dataset.songId = song.id
      spare.src = niche.streamUrl(song.id)
    },
    [niche, el0, el1],
  )

  // Fetch the next track's large cover at the same time, so Now Playing has it cached when the track starts.
  const isPlaying = !!current && startedId === current.id
  useEffect(() => {
    if (!isPlaying || !upcomingCover || upcomingCover === currentCover) return
    const url = client.coverArtUrl(upcomingCover, largePx())
    if (url) new Image().src = url
  }, [client, isPlaying, upcomingCover, currentCover])

  useEffect(() => {
    for (const el of [el0, el1]) if (el) el.volume = volume
    localStorage.setItem('niche.volume', String(volume))
  }, [el0, el1, volume])

  const load = useCallback((queue: Song[], index: number, original: Song[] | null) => {
    setQ((s) => ({ queue, index, original, loadId: s.loadId + 1 }))
  }, [])

  const playAt = useCallback((index: number) => setQ((s) => ({ ...s, index, loadId: s.loadId + 1 })), [])

  const playSongs = useCallback(
    (songs: Song[], start = 0) => {
      if (!songs.length) return
      connectAudio([el0, el1]) // inside the user's gesture (see analyser.ts)
      mark('play:request')
      errorStreak.current = 0
      if (latest.current.shuffle) {
        const first = songs[start]!
        load([first, ...shuffled(songs.filter((_, i) => i !== start))], 0, songs)
      } else load(songs, start, null)
    },
    [load, el0, el1],
  )

  const next = useCallback(
    (auto = false) => {
      const { q, repeat } = latest.current
      if (!auto) mark('play:request')
      const i = nextIndex(q.queue.length, q.index, repeat, auto)
      if (i !== null) playAt(i)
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
    const { q, repeat } = latest.current
    mark('play:request')
    const i = prevIndex(q.queue.length, q.index, repeat)
    if ((audio?.currentTime ?? 0) > 3 || i === null) seek(0)
    else playAt(i)
  }, [audio, seek, playAt])

  const toggle = useCallback(() => {
    if (!audio || !latest.current.current) return
    connectAudio([el0, el1])
    if (audio.error) {
      // The stream died (e.g. network drop). Reload it and continue where it stopped.
      resumeAt.current = audio.currentTime
      playAt(latest.current.q.index)
    } else if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  }, [audio, playAt, el0, el1])

  const enqueue = useCallback(
    (songs: Song[]) => {
      if (!latest.current.q.queue.length) return playSongs(songs)
      setQ((s) => ({ ...s, queue: [...s.queue, ...songs], original: s.original && [...s.original, ...songs] }))
    },
    [playSongs],
  )

  const playNext = useCallback(
    (songs: Song[]) => {
      if (!latest.current.q.queue.length) return playSongs(songs)
      setQ((s) => {
        const queue = [...s.queue]
        queue.splice(s.index + 1, 0, ...songs)
        return { ...s, queue, original: s.original && [...s.original, ...songs] }
      })
    },
    [playSongs],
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

  const move = useCallback((from: number, to: number) => setQ((s) => moveInQueue(s, from, to)), [])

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

  async function handleError(el: HTMLAudioElement) {
    const song = latest.current.current
    if (!song || !el.error) return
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
      // The grid-size image, which is cached already; another size would be a cold request.
      artwork: [
        {
          src: new URL(client.coverArtUrl(currentCover ?? undefined, coverPx(GRID_COVER)) ?? '/favicon.svg', location.href).href,
          sizes: `${coverPx(GRID_COVER)}x${coverPx(GRID_COVER)}`,
        },
      ],
    })
  }, [client, current, currentCover])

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

  function settle(el: HTMLAudioElement) {
    if (!started.current) return
    const remaining = (latest.current.current?.duration || el.duration) - el.currentTime
    // NETWORK_IDLE too: a track swapped in from the standby is often fully buffered already, and fires no new `suspend`.
    const idle = suspended.current || el.networkState === HTMLMediaElement.NETWORK_IDLE
    if (shouldPreload({ suspended: idle, sincePlaying: (performance.now() - playingAt.current) / 1000, remaining }))
      setActiveSettled(true)
  }

  function updatePositionState(el: HTMLAudioElement) {
    if (!('mediaSession' in navigator) || !Number.isFinite(el.duration)) return
    try {
      navigator.mediaSession.setPositionState({
        duration: el.duration,
        position: Math.min(el.currentTime, el.duration),
        playbackRate: el.playbackRate,
      })
    } catch {
      /* ignore transient invalid states */
    }
  }

  // The whole theme follows the playing track's cover; nothing playing, the default.
  useEffect(() => {
    if (currentCover === null) return // the library is still loading
    const url = client.coverArtUrl(currentCover, coverPx(GRID_COVER))
    if (!url) return applyTheme(null)
    let live = true
    themeFromCover(url)
      .then((theme) => live && applyTheme(theme))
      .catch(() => live && applyTheme(null))
    return () => {
      live = false
    }
  }, [client, currentCover])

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
    playSongs,
    playAt: (i) => {
      connectAudio([el0, el1])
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
    move,
    warm,
  }

  // The standby element's events (its preload) are ignored; only the active one drives state.
  const active =
    (fn: (el: HTMLAudioElement) => void) =>
    (e: SyntheticEvent<HTMLAudioElement>) => {
      if (Number(e.currentTarget.dataset.slot) === slot.current) fn(e.currentTarget)
    }
  const events = {
    onPlay: active(() => {
      setPlaying(true)
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
    }),
    onPause: active(() => {
      setPlaying(false)
      setAudioLoading(false) // paused before it started
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
    }),
    onWaiting: active(() => setBuffering(true)),
    onLoadStart: active(() => {
      if (!timing.current) return
      mark('play:loadstart')
      measure('play: src → loadstart', 'play:src')
    }),
    onCanPlay: active(() => {
      if (!timing.current) return
      mark('play:canplay')
      measure('play: loadedmetadata → canplay', 'play:loadedmetadata')
    }),
    onPlaying: active(() => {
      setBuffering(false)
      setAudioLoading(false)
      if (timing.current) {
        timing.current = false
        // A preloaded track fires no load events of its own, so only measure a fresh load here.
        if (lastMark('play:canplay') > lastMark('play:src')) measure('play: canplay → playing', 'play:canplay')
        // Auto-advance after `ended` is the track-to-track gap; anything else is a user request.
        if (lastMark('play:ended') > lastMark('play:request')) measure('play: ended → next playing (gap)', 'play:ended')
        else measure('play: request → playing', 'play:request')
      }
      errorStreak.current = 0
      const song = latest.current.current
      if (!started.current && song) {
        started.current = true
        playingAt.current = performance.now()
        tracker.start(song.id, song.duration)
        setStartedId(song.id)
      }
    }),
    onLoadedMetadata: active((el) => {
      if (timing.current) {
        mark('play:loadedmetadata')
        measure('play: src → loadedmetadata', 'play:src')
      }
      if (resumeAt.current !== null) el.currentTime = resumeAt.current
      resumeAt.current = null
      updatePositionState(el)
    }),
    onTimeUpdate: active((el) => {
      tracker.progress(el.currentTime)
      settle(el)
      updatePositionState(el)
    }),
    // The browser stopped fetching: enough is buffered. The standby's own suspend is ignored.
    onSuspend: active((el) => {
      suspended.current = true
      settle(el)
    }),
    onSeeking: active(() => tracker.seeked()),
    onEnded: active(() => {
      mark('play:ended')
      next(true)
    }),
    onError: active((el) => {
      setBuffering(false)
      setAudioLoading(false) // never leave the cover warm-up paused
      void handleError(el)
    }),
  }

  return (
    <PlayerContext.Provider value={value}>
      {children}
      {[setEl0, setEl1].map((ref, i) => (
        <audio key={i} data-slot={i} ref={ref} preload="auto" {...events} />
      ))}
    </PlayerContext.Provider>
  )
}
