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
import { evened, gainDb, useEven } from './loudness'
import { GaplessFeed, gaplessContainer, type Segment } from './gapless'
import { makeAudio, NativeFeed, type Feed, type NativeAudio } from './nativeAudio'
import { desktopApp } from '../lib/desktop'
import { moveInQueue, queuedByHand } from './queue'
import { isManual } from '../lib/queueOrigin'
import { positionOf } from './position'
import { nextIndex, prevIndex, shouldPreload } from './schedule'
import { mediaArtwork } from './artwork'
import { ScrobbleTracker } from './scrobble'
import { Outbox } from './outbox'
import { isKept } from '../lib/offline'
import { forgive, isSkip, recordSkip } from '../lib/skips'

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
  /** Where the current track starts on `audio`'s timeline, in seconds: 0, except in a gapless run of tracks. */
  trackStart: number
  current: Song | undefined
  queue: Song[]
  index: number
  playing: boolean
  buffering: boolean
  /** Where the last session's track waits, in seconds, from `restore` until something plays; nothing is loaded. Else null. */
  waiting: number | null
  /** Where the current track's stream broke off, in seconds, while it is silent for that. */
  broken: number | null
  shuffle: boolean
  repeat: Repeat
  volume: number
  /** Puts a queue back, paused at `position` of its track, without loading anything. */
  restore: (songs: Song[], index: number, position: number) => void
  /** `at`: seconds into the first song to start from (listening together). */
  playSongs: (songs: Song[], start?: number, at?: number, alone?: boolean) => void
  playAt: (index: number) => void
  toggle: () => void
  /** Pauses, and keeps a stream that broke off from going on by itself. */
  pause: () => void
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
  /** Drops every entry after the current track, in one update (a long queue, removed one by one, is O(n²)). */
  clearAfter: () => void
  /** Moves a queue entry; the current track keeps playing. The standby element follows the new next track. */
  move: (from: number, to: number) => void
  /**
   * Fetches the start of a song, so playing it starts at once. `hover`: the pointer or focus rests
   * on it; only the gapless feed acts on that, since the plain path would give up its preloaded next track.
   */
  warm: (song: Song, hover?: boolean) => void
}

const PlayerContext = createContext<Player | null>(null)

export function usePlayer() {
  const p = useContext(PlayerContext)
  if (!p) throw new Error('usePlayer outside PlayerProvider')
  return p
}

/** Current position, read straight from the audio element so only subscribers re-render. */
export function usePlaybackTime(): { position: number; duration: number } {
  const { audio, current, trackStart, waiting, broken } = usePlayer()
  const position = useSyncExternalStore(
    (cb) => {
      if (!audio) return () => {}
      const events = ['timeupdate', 'seeking', 'emptied', 'loadedmetadata']
      events.forEach((e) => audio.addEventListener(e, cb))
      return () => events.forEach((e) => audio.removeEventListener(e, cb))
    },
    () => positionOf({ audio, trackStart, waiting, broken }),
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
  // Gapless: where MSE takes MP3, el0 alone plays every track through `feed`, and the
  // next track is appended to the same timeline instead of preloaded in el1.
  const [feed, setFeed] = useState<Feed | null>(null)
  /** The current track's segment on the feed's timeline, and its start in seconds (also as state, for renders). */
  const seg = useRef<Segment | null>(null)
  const [trackStart, setTrackStartState] = useState(0)
  const startSec = useRef(0)
  const setTrackStart = useCallback((t: number) => {
    startSec.current = t
    setTrackStartState(t)
  }, [])
  /** Bumped when a feed finishes, so the chain effect looks again. */
  const [feedTick, setFeedTick] = useState(0)
  /** The current track's stream failed (a feed has no `el.error`); play resumes it. */
  const feedFailed = useRef(false)
  const onFeed = useRef<(s: Segment, err?: unknown) => void>(() => {})
  /** Songs the feed failed on: they play through the plain element from then on. */
  const plain = useRef(new Set<string>())
  /** MSE takes MP3 only (FLAC, M4A and others play through the plain element); the desktop app takes them all. */
  const feedable = (song: Song) => !!desktopApp || ((!song.suffix || song.suffix.toLowerCase() === 'mp3') && !plain.current.has(song.id))

  const current = q.queue[q.index]
  // Audio event handlers read the latest state through this ref.
  const latest = useRef({ q, repeat, shuffle, current, playing })
  latest.current = { q, repeat, shuffle, current, playing }

  const started = useRef(false)
  const errorStreak = useRef(0)
  const resumeAt = useRef<number | null>(null)
  /** `resumeAt` is where a new play starts, not where a broken one goes on. */
  const joinedLate = useRef(false)
  /** `waiting`, for callbacks and the start effect: while it is set, nothing loads. */
  const waitingAt = useRef<number | null>(null)
  const [waiting, setWaitingState] = useState<number | null>(null)
  /** Sound is wanted: the last word was play, not pause. A broken stream leaves it as it was. */
  const wanted = useRef(false)
  /** The load at which the timeline ran into a song that is no longer next (crossed). */
  const missed = useRef<number>(undefined)
  const setWaiting = useCallback((at: number | null) => {
    waitingAt.current = at
    setWaitingState(at)
  }, [])
  /** Where the stream broke off, while there is no sound: play goes on from there. */
  const brokenAt = useRef<number | null>(null)
  const [broken, setBrokenState] = useState<number | null>(null)
  const setBroken = useCallback((at: number | null) => {
    brokenAt.current = at
    setBrokenState(at)
  }, [])
  // Perf marks run from a new src until its first `playing`, not on resume after a pause.
  const timing = useRef(false)
  const outbox = useMemo(() => {
    const user = client.credentials.username
    return new Outbox(user, {
      // Navidrome counts the play and forwards it to Last.fm.
      count: (id, at) => client.scrobble(id, true, at),
      // Our own history.
      store: (play) => niche.addPlay(play).then(() => addPlayToHistory(play, user)),
    })
  }, [client, niche])
  useEffect(() => {
    const flush = () => void outbox.flush()
    flush() // what an earlier visit couldn't send
    addEventListener('online', flush)
    return () => (removeEventListener('online', flush), outbox.stop())
  }, [outbox])
  const tracker = useMemo(
    () => new ScrobbleTracker((id, submission, startedAt) => {
      const song = latest.current.q.queue.find((x) => x.id === id)
      // "Now playing" is only true now: one that doesn't arrive isn't sent again.
      if (!submission) return void client.scrobble(id, false).catch(() => {})
      if (!song) return
      forgive(client.credentials.username, song.id)
      void outbox.add({ id, at: startedAt, play: { uts: Math.floor(startedAt / 1000), artist: song.artist, album: song.album, track: song.title } })
    }),
    [client, outbox],
  )

  useEffect(() => {
    const container = gaplessContainer()
    if (!el0 || (!container && !desktopApp)) return
    const changed = (s: Segment, err?: unknown) => onFeed.current(s, err)
    const f = desktopApp ? new NativeFeed(el0 as unknown as NativeAudio, desktopApp.port, changed) : new GaplessFeed(el0, container!, changed)
    setFeed(f)
    return () => f.stop()
  }, [el0])

  /** Position in the current track, in seconds. */
  const position = (el: HTMLAudioElement) => waitingAt.current ?? brokenAt.current ?? Math.max(0, el.currentTime - startSec.current)

  /** The current track began to sound: count it for scrobbles, and let the next one load. */
  const trackStarted = useCallback(
    (song: Song) => {
      started.current = true
      playingAt.current = performance.now()
      tracker.start(song.id, song.duration)
      setStartedId(song.id)
    },
    [tracker],
  )

  // Before the start effect, so a track with another gain (loudness.ts) starts at its own level.
  const even = useEven()
  const db = even ? gainDb(current, q.queue[q.index - 1], q.queue[q.index + 1]) : null
  useEffect(() => {
    for (const el of [el0, el1]) if (el) el.volume = evened(volume, db)
  }, [el0, el1, volume, db])
  useEffect(() => localStorage.setItem('niche.volume', String(volume)), [volume])

  // Start the current track whenever a (re)load is requested.
  useEffect(() => {
    const song = latest.current.current
    const active = slot.current === 0 ? el0 : el1
    const spare = slot.current === 0 ? el1 : el0
    if (!active || !spare || !song || waitingAt.current !== null) return
    // A resume after a dropped stream is the same play, not a new one.
    const resuming = resumeAt.current !== null
    if (!resuming || joinedLate.current) started.current = false
    joinedLate.current = false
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
    if (feed) delete el0?.dataset.songId // whatever el0 held before the feed took it
    if (feed && active === el0 && feedable(song)) {
      const segs = feed.segments
      const now = seg.current
      const next = now ? segs[segs.indexOf(now) + 1] : undefined
      // Already on the timeline: the next track (Next pressed), or this one again (repeat-one, picked again).
      const target = resuming || feedFailed.current ? undefined : next?.id === song.id ? next : now?.id === song.id ? now : undefined
      feedFailed.current = false
      if (target) {
        seg.current = target
        // No rate yet: nothing of the first song has arrived, and it starts at 0.
        setTrackStart(feed.rate ? target.start / feed.rate : 0)
        feed.seek(target, 0)
        if (!active.paused) {
          timing.current = false
          setAudioLoading(false)
          trackStarted(song)
        }
      } else {
        // A new timeline. After a broken stream, the same play goes on from where it stopped.
        const at = resumeAt.current ?? 0
        resumeAt.current = null
        setTrackStart(0)
        void feed.load(song.id, niche.streamUrl(song.id), song.duration, at)
        seg.current = feed.segments[0] ?? null // added before load's first await
      }
      void play(active)
      return
    }
    if (feed) {
      // Not for the feed: a plain load into el0, as without MSE.
      feed.stop()
      seg.current = null
      setTrackStart(0)
    }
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
  }, [el0, el1, niche, q.loadId, feed])

  // Once the current track is playing and has buffered enough (shouldPreload), buffer the one
  // that follows it in the standby element, so the preload doesn't compete with the current track.
  const upcoming = nextIndex(q.queue.length, q.index, repeat, true)
  const upcomingId = upcoming === null ? undefined : q.queue[upcoming]?.id
  const upcomingCover = useSongCover(upcoming === null ? undefined : q.queue[upcoming])
  const currentCover = useSongCover(current)
  useEffect(() => {
    if (feed || !standby || !current || startedId !== current.id || !activeSettled) return
    // Hidden, the next start is a fresh load (above), so a preload would only double the traffic.
    if (document.visibilityState === 'hidden') return
    // Nothing next, or repeat-one, which rewinds the active element instead.
    if (!upcomingId || upcomingId === current.id) return
    if (standby.dataset.songId === upcomingId && !standby.error) return
    standby.preload = 'auto'
    standby.dataset.songId = upcomingId
    standby.src = niche.streamUrl(upcomingId)
    // `playing`: a warm (below) may have taken the standby while paused; re-target on resume.
  }, [feed, niche, standby, current, startedId, activeSettled, upcomingId, playing])

  // Gapless: once the current track has arrived in full, append the next one after it. Repeat-one
  // and the end of the queue append nothing; the feed then ends and `ended` takes over.
  const upcomingSong = upcoming === null ? undefined : q.queue[upcoming]
  useEffect(() => {
    const now = seg.current
    if (!feed || !el0 || !current || startedId !== current.id || now?.id !== current.id) return
    const next = feed.segments[feed.segments.indexOf(now) + 1]
    const want = upcomingSong && upcomingSong.id !== current.id && feedable(upcomingSong) ? upcomingSong : undefined
    if (next?.id === want?.id) return
    // The queue changed after the next track was appended; not when it is about to play anyway.
    if (next) {
      if (el0.currentTime > next.start / feed.rate - 1) return
      feed.unchain(now)
    }
    if (want) feed.chain(want.id, niche.streamUrl(want.id), want.duration)
  }, [feed, el0, niche, current, startedId, upcomingSong, feedTick])

  // Opening an album warms its first track in the spare element. Only while
  // nothing plays, so it never competes with music. `metadata` fetches the start of the file,
  // not the whole track; the start effect's swap path then plays it with no new request.
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const warm = useCallback(
    (song: Song, hover = false) => {
      if (feed) {
        // Only the first 64 KB, into memory: cheap enough even while music plays. A hover waits a
        // moment, so a pointer sweeping down a list doesn't fetch every row it crosses.
        clearTimeout(hoverTimer.current)
        if (!feedable(song) || latest.current.current?.id === song.id) return
        const go = () => feed.warm(song.id, niche.streamUrl(song.id))
        if (hover) hoverTimer.current = setTimeout(go, 150)
        else go()
        return
      }
      if (hover) return
      const active = slot.current === 0 ? el0 : el1
      const spare = slot.current === 0 ? el1 : el0
      if (latest.current.playing || !spare || (spare.dataset.songId === song.id && !spare.error)) return
      // Paused on this very song: the active element has it, and the rewind path will reuse it.
      if (active?.dataset.songId === song.id && !active.error) return
      spare.preload = 'metadata'
      spare.dataset.songId = song.id
      spare.src = niche.streamUrl(song.id)
    },
    [niche, el0, el1, feed],
  )

  // Fetch the next track's large cover at the same time, so Now Playing has it cached when the track starts.
  const isPlaying = !!current && startedId === current.id
  useEffect(() => {
    if (!isPlaying || !upcomingCover || upcomingCover === currentCover) return
    const url = client.coverArtUrl(upcomingCover, largePx())
    if (url) new Image().src = url
  }, [client, isPlaying, upcomingCover, currentCover])

  const load = useCallback(
    (queue: Song[], index: number, original: Song[] | null) => {
      setWaiting(null)
      setBroken(null)
      setQ((s) => ({ queue, index, original, loadId: s.loadId + 1 }))
    },
    [setWaiting, setBroken],
  )

  const playAt = useCallback(
    (index: number) => {
      // Where a broken stream was to go on is that song's alone.
      if (index !== latest.current.q.index) {
        resumeAt.current = null
        joinedLate.current = false
        setBroken(null)
      }
      setWaiting(null)
      setQ((s) => ({ ...s, index, loadId: s.loadId + 1 }))
    },
    [setWaiting, setBroken],
  )

  const restore = useCallback(
    (songs: Song[], index: number, position: number) => {
      const song = songs[index]
      if (!song) return
      // Left at its very end: from the top, not a second of silence.
      setWaiting(song.duration && position > song.duration - 2 ? 0 : position)
      setQ((s) => ({ ...s, queue: songs, index, original: null }))
    },
    [setWaiting],
  )

  const playSongs = useCallback(
    (songs: Song[], start = 0, at = 0, alone = false) => {
      if (!songs.length) return
      const { q: was } = latest.current
      const given = new Set(songs)
      const mine = alone ? { next: [], later: [] } : queuedByHand(was.queue, was.index, (x) => isManual(x) && !given.has(x))
      // Always set: a start asked for and not yet used belongs to the song this one replaces.
      resumeAt.current = at > 0 ? at : null
      joinedLate.current = at > 0
      connectAudio([el0, el1]) // inside the user's gesture (see analyser.ts)
      mark('play:request')
      errorStreak.current = 0
      if (latest.current.shuffle) {
        const first = songs[start]!
        load([first, ...mine.next, ...shuffled(songs.filter((_, i) => i !== start)), ...mine.later], 0, [...songs, ...mine.next, ...mine.later])
      } else load([...songs.slice(0, start + 1), ...mine.next, ...songs.slice(start + 1), ...mine.later], start, null)
      const n = mine.next.length
      if (n)
        notify(n === 1 ? `“${mine.next[0]!.title}” still plays next` : `the ${n} songs you queued still play next`, 'info', {
          action: {
            label: n === 1 ? 'drop it' : 'drop them',
            run: () => {
              const gone = new Set(mine.next)
              setQ((s) => {
                const stay = (x: Song, i: number) => i <= s.index || !gone.has(x)
                return { ...s, queue: s.queue.filter(stay), original: s.original && s.original.filter((x) => !gone.has(x)) }
              })
            },
          },
        })
    },
    [load, el0, el1, notify],
  )

  const next = useCallback(
    (auto = false) => {
      const { q, repeat, current } = latest.current
      if (!auto) {
        mark('play:request')
        if (current && started.current && isSkip(tracker.listenedSeconds, current.duration)) recordSkip(client.credentials.username, current)
      }
      const i = nextIndex(q.queue.length, q.index, repeat, auto)
      if (i !== null) playAt(i)
      else if (auto) audio?.pause()
    },
    [audio, playAt, tracker, client],
  )

  /** Seeks to `t` seconds into the current track. */
  const seek = useCallback(
    (t: number) => {
      if (!audio || !Number.isFinite(t)) return
      if (waitingAt.current !== null) setWaiting(Math.min(Math.max(0, t), latest.current.current?.duration || t))
      else if (brokenAt.current !== null && (audio.error || feedFailed.current || audio.readyState < 1)) setBroken((resumeAt.current = Math.min(Math.max(0, t), latest.current.current?.duration || t)))
      else if (feed && seg.current) feed.seek(seg.current, Math.min(Math.max(0, t), latest.current.current?.duration || t))
      else audio.currentTime = Math.max(0, Math.min(t, audio.duration || t))
    },
    [audio, feed, setWaiting, setBroken],
  )

  const previous = useCallback(() => {
    const { q, repeat } = latest.current
    mark('play:request')
    const i = prevIndex(q.queue.length, q.index, repeat)
    if ((audio ? position(audio) : 0) > 3 || i === null) seek(0)
    else playAt(i)
  }, [audio, seek, playAt])

  const toggle = useCallback(() => {
    if (!audio || !latest.current.current) return
    connectAudio([el0, el1])
    if (waitingAt.current !== null) {
      // The last session's track: loads now, from where it was, as a new play.
      const at = waitingAt.current
      mark('play:request')
      playAt(latest.current.q.index)
      resumeAt.current = at || null
      joinedLate.current = at > 0
    } else if (audio.ended) {
      // The queue played out (repeat off): on with what was added since, or again from the top. The
      // element's own play() would replay the last track without counting it, or whatever its
      // gapless timeline began with.
      mark('play:request')
      playAt(nextIndex(latest.current.q.queue.length, latest.current.q.index, 'off', false) ?? 0)
    } else if (audio.error || feedFailed.current) {
      // The stream died (e.g. network drop). Reload it and continue where it stopped.
      // Tried and failed again already: that try never got as far as the place it was given.
      resumeAt.current ??= position(audio)
      playAt(latest.current.q.index)
    } else if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  }, [audio, playAt, el0, el1])

  // Out of the tunnel: on by itself, unless that took so long that sound would come as a surprise.
  const lost = broken !== null
  useEffect(() => {
    if (!lost) return
    const since = Date.now()
    const back = () => {
      // Not when it was paused meanwhile, nor over a try that is under way.
      if (wanted.current && Date.now() - since < 10 * 60_000 && (audio?.error || feedFailed.current)) toggle()
    }
    addEventListener('online', back)
    return () => removeEventListener('online', back)
  }, [lost, audio, toggle])

  const pause = useCallback(() => {
    wanted.current = false
    audio?.pause()
  }, [audio])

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
        // Next in the unshuffled order too.
        const original = s.original && [...s.original]
        const cur = s.queue[s.index]
        original?.splice(cur ? original.findIndex((x) => x.id === cur.id) + 1 || original.length : original.length, 0, ...songs)
        return { ...s, queue, original }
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

  const clearAfter = useCallback(
    () =>
      setQ((s) => {
        const queue = s.queue.slice(0, s.index + 1)
        const kept = new Set(queue.map((x) => x.id))
        return { ...s, queue, original: s.original && s.original.filter((x) => kept.has(x.id)) }
      }),
    [],
  )

  const move = useCallback((from: number, to: number) => setQ((s) => moveInQueue(s, from, to)), [])

  const toggleShuffle = useCallback(() => {
    // Both updates are decided here, not inside an updater: React may run an updater twice
    // (StrictMode does), which shuffled twice and lost the order to restore.
    const on = latest.current.shuffle
    latest.current.shuffle = !on // a second press before the re-render sees this one
    setShuffle(!on)
    setQ((s) => {
      const cur = s.queue[s.index]
      if (!cur) return s
      if (!on) {
        // What was put next by hand stays next.
        const { next } = queuedByHand(s.queue, s.index, isManual)
        const kept = new Set<Song>([cur, ...next])
        return { ...s, queue: [cur, ...next, ...shuffled(s.queue.filter((x) => !kept.has(x)))], index: 0, original: s.queue }
      }
      const queue = s.original ?? s.queue
      return { ...s, queue, original: null, index: Math.max(0, queue.findIndex((x) => x.id === cur.id)) }
    })
  }, [])

  const cycleRepeat = useCallback(() => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')), [])
  const setVolume = useCallback((v: number) => setVolumeState(Math.min(1, Math.max(0, Math.round(v * 100) / 100))), [])
  const seekBy = useCallback((d: number) => audio && seek(position(audio) + d), [audio, seek])

  /** Not every browser says that an element with an error is paused. */
  function silent() {
    setPlaying(false)
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
  }

  /** A failed stream: the element's error, or (no element) the feed's. */
  async function handleError(el?: HTMLAudioElement) {
    const song = latest.current.current
    if (!song || (el && !el.error)) return
    if (!wanted.current) {
      // Broke off while paused: nothing to say, and nothing else to start. Play tries again.
      const at = slot.current === 0 ? el0 : el1
      return setBroken((resumeAt.current ??= at ? position(at) : 0))
    }
    errorStreak.current++
    // Something else chosen, or this tried again, while it asks: its answer is about the past.
    const { loadId } = latest.current.q
    const past = () => latest.current.q.loadId !== loadId || latest.current.current !== song
    try {
      // Find out why: if the server is fine, the file itself is the problem.
      await client.checkServer()
    } catch (err) {
      if (!(err instanceof SubsonicError) || err.kind !== 'network') return // auth failures sign the user out via the client
      if (past()) return
      // Without a connection, on to the next song kept on this device, if there is one.
      const { q, repeat } = latest.current
      const order = [...q.queue.keys()].slice(q.index + 1).concat(repeat === 'off' ? [] : [...q.queue.keys()].slice(0, q.index))
      const here = isKept(song.id) ? undefined : order.find((i) => isKept(q.queue[i]!.id))
      if (here === undefined) {
        const at = slot.current === 0 ? el0 : el1
        setBroken((resumeAt.current ??= at ? position(at) : 0))
        silent()
        return notify('connection lost. it goes on from here when you are back online, or press play', 'error')
      }
      notify('no connection: playing what you kept offline')
      playAt(here)
      return
    }
    if (past()) return
    if (errorStreak.current >= 3) {
      silent()
      notify('three songs in a row failed to play: stopped', 'error')
      return
    }
    notify(`couldn’t play “${song.title}”: on to the next`, 'error')
    // Not next(true): repeat-one would try the broken one again.
    const { q, repeat } = latest.current
    const i = nextIndex(q.queue.length, q.index, repeat, false)
    if (i !== null) playAt(i)
    else audio?.pause()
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
      artwork: mediaArtwork(client.coverArtUrl(currentCover ?? undefined, coverPx(GRID_COVER)), currentCover !== null, current.id, coverPx(GRID_COVER)),
    })
  }, [client, current, currentCover])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => toggle()],
      ['pause', () => pause()],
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
  }, [toggle, pause, previous, next, seek, seekBy])

  // Signed out: the lock screen's play button would start the last song again.
  useEffect(
    () => () => {
      for (const el of [el0, el1]) {
        if (!el) continue
        el.pause()
        el.removeAttribute('src')
        el.load()
      }
      if (!el0 || !('mediaSession' in navigator)) return
      const ms = navigator.mediaSession
      ms.metadata = null
      ms.playbackState = 'none'
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward'] as const) {
        try {
          ms.setActionHandler(action, null)
        } catch {
          /* action not supported by this browser */
        }
      }
    },
    [el0, el1],
  )

  function settle(el: HTMLAudioElement) {
    if (!started.current) return
    const remaining = (latest.current.current?.duration || el.duration) - el.currentTime
    // NETWORK_IDLE too: a track swapped in from the standby is often fully buffered already, and fires no new `suspend`.
    const idle = suspended.current || el.networkState === HTMLMediaElement.NETWORK_IDLE
    if (shouldPreload({ suspended: idle, sincePlaying: (performance.now() - playingAt.current) / 1000, remaining }))
      setActiveSettled(true)
  }

  function updatePositionState(el: HTMLAudioElement) {
    // A gapless timeline holds several tracks: the song's own duration, not the element's.
    const duration = latest.current.current?.duration || (seg.current ? NaN : el.duration)
    if (!('mediaSession' in navigator) || !Number.isFinite(duration) || duration <= 0) return
    try {
      navigator.mediaSession.setPositionState({
        duration,
        position: Math.min(position(el), duration),
        playbackRate: el.playbackRate,
      })
    } catch {
      /* ignore transient invalid states */
    }
  }

  // The whole theme follows the playing track's cover; nothing playing, the default. A track that
  // waits from the last session has not played yet.
  const idle = waiting !== null
  useEffect(() => {
    if (idle) return applyTheme(null)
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
  }, [client, currentCover, idle])

  onFeed.current = (s, err) => {
    // A failed next track has dropped out of the timeline; it loads afresh when its turn comes.
    // No tick for it: the chain effect would ask for it again at once, for as long as this one plays.
    if (err && s !== seg.current) return
    setFeedTick((n) => n + 1)
    if (!err) return
    const song = latest.current.current
    if (song && !desktopApp && !plain.current.has(song.id)) {
      // Maybe the file, maybe MSE: try once more without the feed, from the same place.
      plain.current.add(song.id)
      if (el0) resumeAt.current = position(el0) || null
      // Paused: the try would start it. It waits for play instead.
      if (!wanted.current) {
        feedFailed.current = true
        return setBroken(resumeAt.current ?? 0)
      }
      playAt(latest.current.q.index)
      return
    }
    feedFailed.current = true
    setBuffering(false)
    setAudioLoading(false)
    void handleError()
  }

  /** Gapless: the playhead crossed into the next track on the timeline. Index moves on, no reload. */
  function crossed(el: HTMLAudioElement) {
    const now = seg.current
    const next = feed && now ? feed.segments[feed.segments.indexOf(now) + 1] : undefined
    if (!feed || !next || el.currentTime < next.start / feed.rate) return
    const { q, repeat } = latest.current
    const i = nextIndex(q.queue.length, q.index, repeat, true)
    const song = i === null ? undefined : q.queue[i]
    if (i === null || song?.id !== next.id) {
      // The queue changed in the last second, too late to take the appended song away: on to the right one.
      if (missed.current === q.loadId) return
      missed.current = q.loadId
      if (i !== null) return playAt(i)
      // Nothing follows any more. Back at the song's end, or the wrong one would go on from here.
      el.pause()
      feed.unchain(now!)
      return
    }
    feed.segments.splice(0, feed.segments.indexOf(next)) // the played ones; the browser frees their bytes
    seg.current = next
    setTrackStart(next.start / feed.rate)
    mark('play:ended')
    mark('play:request')
    measure('play: ended → next playing (gap)', 'play:ended') // 0 by construction: one timeline
    setQ((s) => ({ ...s, index: i }))
    started.current = false
    errorStreak.current = 0
    trackStarted(song)
  }

  const value: Player = {
    audio,
    trackStart,
    current,
    queue: q.queue,
    index: q.index,
    playing,
    buffering,
    waiting,
    broken,
    shuffle,
    repeat,
    volume,
    restore,
    playSongs,
    playAt: (i) => {
      connectAudio([el0, el1])
      mark('play:request')
      playAt(i)
    },
    toggle,
    pause,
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
    clearAfter,
    move,
    warm,
  }

  // The standby element's events (its preload) are ignored; only the active one drives state.
  const active =
    (fn: (el: HTMLAudioElement) => void) =>
    (e: Pick<SyntheticEvent<HTMLAudioElement>, 'currentTarget'>) => {
      if (Number(e.currentTarget.dataset.slot) === slot.current) fn(e.currentTarget)
    }
  const events = {
    onPlay: active(() => {
      setPlaying(true)
      wanted.current = true
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
    }),
    onPause: active((el) => {
      setPlaying(false)
      // A stream that breaks off pauses too (Chromium says so); nobody asked for that.
      if (!el.error && !feedFailed.current) wanted.current = false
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
      if (brokenAt.current !== null) {
        resumeAt.current = null
        setBroken(null)
      }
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
      if (!started.current && song) trackStarted(song)
    }),
    onLoadedMetadata: active((el) => {
      if (timing.current) {
        mark('play:loadedmetadata')
        measure('play: src → loadedmetadata', 'play:src')
      }
      // The feed seeks by itself, on its own timeline.
      if (resumeAt.current !== null && !seg.current) el.currentTime = resumeAt.current
      if (!seg.current) resumeAt.current = null
      updatePositionState(el)
    }),
    onTimeUpdate: active((el) => {
      crossed(el)
      // Silent, and the place shown is only where it goes on: nothing is being heard.
      if (brokenAt.current === null) tracker.progress(position(el))
      else tracker.seeked()
      if (!feed) settle(el)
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
      if (feed && seg.current) {
        // The MediaSource itself failed: a CSP still without `blob:` in media-src (a Caddy that
        // kept its old config), or a browser that won't decode it. The plain path never needed
        // it, so drop the feed for this session; the start effect reloads the song from here.
        resumeAt.current = position(el) || null
        feed.stop()
        seg.current = null
        setTrackStart(0)
        setFeed(null)
        return
      }
      void handleError(el)
    }),
  }

  // In the desktop app there are no elements on the page: these stand in for them, with the same handlers.
  const heard = useRef(events)
  heard.current = events
  useEffect(() => {
    if (!desktopApp) return
    const made = [setEl0, setEl1].map((set, i) => {
      const el = makeAudio()
      el.dataset.slot = String(i)
      for (const on of Object.keys(events) as Array<keyof typeof events>) el.addEventListener(on.slice(2).toLowerCase(), () => heard.current[on]({ currentTarget: el }))
      set(el)
      return el as unknown as NativeAudio
    })
    return () => made.forEach((el) => el.destroy())
  }, [])

  return (
    <PlayerContext.Provider value={value}>
      {children}
      {!desktopApp && [setEl0, setEl1].map((ref, i) => (
        <audio key={i} data-slot={i} ref={ref} preload="auto" {...events} />
      ))}
    </PlayerContext.Provider>
  )
}
