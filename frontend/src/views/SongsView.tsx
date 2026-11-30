import { useEffect, useMemo, useRef, useState } from 'react'
import { useAllSongs } from '../lib/songs'
import { useTrackPlays } from '../lib/playcounts'
import { parseSongSort, SONG_SORTS, sortSongs, type SongSort } from '../lib/sort'
import { TrackList } from '../components/TrackList'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

const LABELS: Record<SongSort, string> = {
  title: 'a–z',
  listened: 'listened',
  scrobbles: 'scrobbles',
  length: 'length',
}

// The whole library, sorted in memory.
export function SongsView() {
  const [sort, setSort] = useState(() => parseSongSort(localStorage.getItem('niche.songSort')))
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>songs</h1>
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
      </header>
      <SortedSongs key={sort} sort={sort} />
    </section>
  )
}

const STEP = 200 // rows rendered at a time: several thousand at once would be slow

function SortedSongs({ sort }: { sort: SongSort }) {
  const { songs, error, retry } = useAllSongs()
  const plays = useTrackPlays()
  // Title order needs no counts; the other modes wait for them rather than jump once they load.
  const counts = sort === 'title' ? undefined : plays
  const sorted = useMemo(
    () => (songs && (sort === 'title' || counts) ? sortSongs(songs, sort, counts ?? (() => 0)) : undefined),
    [songs, sort, counts],
  )
  const [shown, setShown] = useState(STEP)
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el || !sorted || shown >= sorted.length) return
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && setShown((n) => n + STEP), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [sorted, shown])

  // Playing a row queues the rows shown, in this order.
  return (
    <>
      {sorted && <TrackList songs={sorted.slice(0, shown)} stats />}
      <Status error={sorted ? undefined : error} onRetry={retry} loading={!sorted && !error} empty={sorted && !sorted.length ? 'No songs yet.' : undefined} />
      <div ref={sentinel} />
    </>
  )
}
