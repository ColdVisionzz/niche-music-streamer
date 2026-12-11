import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { Song } from '../api/subsonic'
import { useAllSongs } from '../lib/songs'
import { useHearts } from '../lib/hearts'
import { useTrackPlays } from '../lib/playcounts'
import { parseSongSort, shuffled, SONG_SORTS, sortSongs, type SongSort } from '../lib/sort'
import { fuzzy } from '../lib/fuzzy'
import { cx, formatListenedShort } from '../lib/format'
import { usePlayer } from '../player/PlayerContext'
import { TrackList } from '../components/TrackList'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

const LABELS: Record<SongSort, string> = {
  title: 'a–z',
  added: 'added',
  listened: 'listened',
  scrobbles: 'scrobbles',
  length: 'length',
}

const num = (n: number) => n.toLocaleString()
export const LIKED = 'niche.songsLiked'

// The whole library, sorted in memory, filtered as you type and shuffled whole.
export function SongsView() {
  const p = usePlayer()
  const [sort, setSort] = useState(() => parseSongSort(localStorage.getItem('niche.songSort')))
  const [query, setQuery] = useState('')
  // Only hearted songs, kept like the sort.
  const [liked, setLiked] = useState(() => localStorage.getItem(LIKED) === '1')
  const hearts = useHearts().songs
  const q = useDeferredValue(query.trim()) // the field stays responsive; matching 6,000 songs takes ~45 ms
  const { songs, error, retry } = useAllSongs()
  const plays = useTrackPlays()
  // Title and added order need no counts; the other modes wait for them rather than jump once they load.
  const countless = sort === 'title' || sort === 'added'
  const counts = countless ? undefined : plays
  const sorted = useMemo(
    () => (songs && (countless || counts) ? sortSongs(songs, sort, counts ?? (() => 0)) : undefined),
    [songs, sort, countless, counts],
  )
  // The search overlay's matcher, over the same text a row shows.
  const list = useMemo(
    () => (liked && !hearts ? undefined : sorted?.filter((x) => (!liked || hearts![x.id]) && (!q || fuzzy(q, `${x.title} ${x.artist} ${x.album}`)))),
    [sorted, q, liked, hearts],
  )
  const seconds = useMemo(() => list?.reduce((t, x) => t + (x.duration || 0), 0) ?? 0, [list])

  return (
    <section>
      <header className={cx(s.pageHead, s.songsHead)}>
        <h1 className={s.pageTitle}>songs</h1>
        <div className={s.songsTools}>
          {/* The whole sorted, filtered list, not only the rows rendered so far. */}
          <button className="btn btn-primary" disabled={!list?.length} onClick={() => list && p.playSongs(shuffled(list))}>
            <I.Shuffle /> Shuffle all
          </button>
          {/* The sorts and "liked" in one row, on a phone one that scrolls sideways. */}
          <div className={s.songsSort}>
            <div className={s.segmented} role="group" aria-label="Sort songs">
              {SONG_SORTS.map((key) => (
                <button
                  key={key}
                  aria-pressed={sort === key}
                  onClick={() => {
                    localStorage.setItem('niche.songSort', key)
                    setSort(key)
                  }}
                >
                  {LABELS[key]}
                </button>
              ))}
            </div>
            <div className={s.segmented}>
              <button
                aria-pressed={liked}
                onClick={() => {
                  localStorage.setItem(LIKED, liked ? '0' : '1')
                  setLiked(!liked)
                }}
              >
                ♥ liked
              </button>
            </div>
          </div>
        </div>
      </header>
      {/* The count beside the filter, as on albums. */}
      <div className={s.filterRow}>
        <label className={s.songsFilter}>
          <span className="label">filter</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="title, artist…" autoComplete="off" spellCheck={false} />
        </label>
        <span className={s.filterCount}>
          {songs && list ? [`${q || liked ? `${num(list.length)} of ` : ''}${num(songs.length)} songs`, formatListenedShort(seconds)].filter(Boolean).join(' · ') : '\u00a0'}
        </span>
      </div>
      {list && <SongRows key={`${sort}\n${q}\n${liked}`} songs={list} />}
      <Status
        error={list ? undefined : error}
        onRetry={retry}
        loading={!list && !error}
        empty={list && !list.length ? (q ? `Nothing matches “${q}”.` : liked ? 'No liked songs yet: ♥ one and it shows here.' : 'No songs yet.') : undefined}
      />
    </section>
  )
}

const STEP = 200 // rows rendered at a time: several thousand at once would be slow

function SongRows({ songs }: { songs: Song[] }) {
  const [shown, setShown] = useState(STEP)
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el || shown >= songs.length) return
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && setShown((n) => n + STEP), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [songs, shown])

  // Playing a row queues the whole list from that row, not only the rows shown.
  return (
    <>
      {songs.length > 0 && <TrackList songs={songs.slice(0, shown)} queue={songs} stats />}
      <div ref={sentinel} />
    </>
  )
}
