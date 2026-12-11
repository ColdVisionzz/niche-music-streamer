import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { Song } from '../api/subsonic'
import { useAllSongs } from '../lib/songs'
import { setQuery as setUrlQuery, useQuery } from '../lib/router'
import { useHearts } from '../lib/hearts'
import { useTrackPlays } from '../lib/playcounts'
import { parseSongSort, shuffled, SONG_SORTS, sortSongs, type SongSort } from '../lib/sort'
import { fuzzy } from '../lib/fuzzy'
import { formatListenedShort } from '../lib/format'
import { usePlayer } from '../player/PlayerContext'
import { TrackList } from '../components/TrackList'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import { SortIcon } from './AlbumsView'
import s from '../components/Library.module.css'

const LABELS: Record<SongSort, string> = {
  title: 'a–z',
  added: 'recently added',
  listened: 'listened',
  scrobbles: 'scrobbles',
  length: 'length',
  liked: 'recently liked',
}

const num = (n: number) => n.toLocaleString()
// The whole library, sorted in memory, filtered as you type and shuffled whole.
export function SongsView() {
  const p = usePlayer()
  const [sort, setSort] = useState(() => parseSongSort(localStorage.getItem('niche.songSort')))
  const [query, setQuery] = useState('')
  // Only hearted songs: #/songs?liked=1, so home can link to it and Back undoes it.
  const params = useQuery()
  const liked = params.get('liked') === '1'
  // It used to stick in storage; the URL holds it now, taken over once from there.
  useEffect(() => {
    if (localStorage.getItem('niche.songsLiked') === '1' && !params.has('liked')) setUrlQuery(new URLSearchParams([...params, ['liked', '1']]), false)
    localStorage.removeItem('niche.songsLiked')
  }, [])
  // "Recently liked" is only offered among liked songs; elsewhere a saved one reads as a–z.
  const by = sort === 'liked' && !liked ? 'title' : sort
  const hearts = useHearts().songs
  const q = useDeferredValue(query.trim()) // the field stays responsive; matching 6,000 songs takes ~45 ms
  const { songs, error, retry } = useAllSongs()
  const plays = useTrackPlays()
  // Title and added order need no counts; the other modes wait for them rather than jump once they load.
  const countless = by === 'title' || by === 'added' || by === 'liked'
  const counts = countless ? undefined : plays
  // Liked order sorts the hearts themselves: they carry when each was liked, the library's copies may not.
  const base = useMemo(() => (by === 'liked' ? hearts && Object.values(hearts) : songs), [by, hearts, songs])
  const sorted = useMemo(
    () => (base && (countless || counts) ? sortSongs(base, by, counts ?? (() => 0)) : undefined),
    [base, by, countless, counts],
  )
  // The search overlay's matcher, over the same text a row shows.
  const list = useMemo(
    () => (liked && !hearts ? undefined : sorted?.filter((x) => (!liked || hearts![x.id]) && (!q || fuzzy(q, `${x.title} ${x.artist} ${x.album}`)))),
    [sorted, q, liked, hearts],
  )
  const seconds = useMemo(() => list?.reduce((t, x) => t + (x.duration || 0), 0) ?? 0, [list])

  return (
    <section>
      <header className={s.pageHead}>
        <div>
          <h1 className={s.pageTitle}>songs</h1>
          <p className={s.pageSub}>
            {songs && list ? [`${q || liked ? `${num(list.length)} of ` : ''}${num(songs.length)} songs`, formatListenedShort(seconds)].filter(Boolean).join(' · ') : '\u00a0'}
          </p>
        </div>
        {/* The whole sorted, filtered list, not only the rows rendered so far. */}
        <button className="btn btn-primary" disabled={!list?.length} onClick={() => list && p.playSongs(shuffled(list))}>
          <I.Shuffle /> shuffle all
        </button>
      </header>
      <div className={s.toolbar}>
        <label className={s.search}>
          <I.Search />
          <input type="search" aria-label="Filter songs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="filter by title, artist or album" autoComplete="off" spellCheck={false} />
        </label>
        <div className={s.toolbarChips}>
          <label className={s.select}>
            <SortIcon />
            <span className="sr-only">Sort songs</span>
            <select
              value={by}
              onChange={(e) => {
                localStorage.setItem('niche.songSort', e.target.value)
                setSort(e.target.value as SongSort)
              }}
            >
              {SONG_SORTS.filter((key) => key !== 'liked' || liked).map((key) => (
                <option key={key} value={key}>
                  {LABELS[key]}
                </option>
              ))}
            </select>
            <I.Down />
          </label>
          <button
            className="chip"
            aria-pressed={liked}
            onClick={() => {
              const next = new URLSearchParams(params)
              if (liked) next.delete('liked')
              else next.set('liked', '1')
              setUrlQuery(next, true)
            }}
          >
            <I.Heart filled={liked} /> liked
          </button>
        </div>
      </div>
      {list && <SongRows key={`${by}\n${q}\n${liked}`} songs={list} />}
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
