import { useEffect, useMemo, useState } from 'react'
import { useLibrary } from '../lib/library'
import { listenedStore } from '../lib/listened'
import { picksStore } from '../lib/picks'
import { ratingsStore } from '../lib/ratings'
import { usePlayCounts, type PlayCounts } from '../lib/playcounts'
import { rekeyAll } from '../lib/albumState'
import { useApp } from '../AppContext'
import { ALBUM_SORTS, parseSort, sortAlbums, type AlbumSort } from '../lib/sort'
import { mark, measure } from '../lib/perf'
import { AlbumGrid } from '../components/AlbumGrid'
import { Status } from '../components/Status'
import { useIsAdmin } from '../lib/admin'
import { buildPlaceholders } from '../lib/placeholders'
import s from '../components/Library.module.css'

const LABELS: Record<AlbumSort, string> = {
  picks: 'staff picks',
  artist: 'album artist',
  played: 'most played',
  rating: 'rating',
  unlistened: 'unlistened',
  random: 'random',
  year: 'year',
  newest: 'recently added',
  title: 'a–z',
}

export function AlbumsView() {
  const [sort, setSort] = useState(() => parseSort(localStorage.getItem('niche.albumSort')))
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>albums</h1>
        <div className={s.segmented} role="group" aria-label="Sort albums">
          {ALBUM_SORTS.map((key) => (
            <button
              key={key}
              aria-pressed={sort === key}
              onClick={() => {
                localStorage.setItem('niche.albumSort', key)
                setSort(key)
              }}
            >
              {LABELS[key]}
            </button>
          ))}
        </div>
      </header>
      <SortedAlbums key={sort} sort={sort} />
    </section>
  )
}

function SortedAlbums({ sort }: { sort: AlbumSort }) {
  useState(() => mark('grid:enter')) // once, on mount, before the first render
  const { niche } = useApp()
  const isAdmin = useIsAdmin()
  const library = useLibrary()
  // Loaded so stored listened entries still follow a retag, though nothing shows them now.
  const listened = listenedStore.use()
  const ratings = ratingsStore.use()
  const picks = picksStore.use()
  const byRating = sort === 'rating' || sort === 'unlistened'
  const plays = usePlayCounts(library.albums, sort === 'played')
  useEffect(() => {
    // Rekey writes the shared files, which only admins may change.
    if (isAdmin && library.albums && listened.albums && ratings.albums && picks.albums) void rekeyAll(niche, library.albums, [listenedStore, ratingsStore, picksStore])
    if (isAdmin && library.albums) void buildPlaceholders(niche, library.albums.flatMap((a) => (a.coverArt ? [a.coverArt] : [])))
  }, [isAdmin, niche, library.albums, listened.albums, ratings.albums, picks.albums])
  // Ratings are a dependency only for the modes that use them, so rating an album elsewhere
  // doesn't reshuffle Random. Rating an album drops it from Unlistened at once.
  const ratingsDep = byRating ? ratings.albums : undefined
  const picksDep = sort === 'picks' ? picks.albums : undefined
  const sorted = useMemo(() => {
    if (!library.albums) return undefined
    if (sort === 'played') return plays && sortAlbums(library.albums, sort, plays.counts)
    if (sort === 'picks') return picksDep && sortAlbums(library.albums, sort, undefined, undefined, new Map(Object.entries(picksDep).map(([id, e]) => [id, e.at])))
    if (!byRating) return sortAlbums(library.albums, sort)
    if (!ratingsDep) return undefined
    const stars = new Map(Object.entries(ratingsDep).map(([id, e]) => [id, e.rating]))
    return sortAlbums(library.albums, sort, undefined, stars)
  }, [library.albums, sort, byRating, ratingsDep, picksDep, plays])
  const error = library.error ?? (byRating ? ratings.error : sort === 'picks' ? picks.error : undefined)
  const retry = () => (library.error ? library.retry() : sort === 'picks' ? picks.retry() : ratings.retry())
  const shown = !!sorted?.length
  useEffect(() => {
    if (!shown) return
    measure('grid: enter → grid rendered', 'grid:enter')
    // Time the covers that are on screen once the grid has rendered.
    const onScreen = [...document.querySelectorAll<HTMLImageElement>('main img.cover')].filter((img) => {
      const r = img.getBoundingClientRect()
      return r.bottom > 0 && r.top < innerHeight
    })
    if (!onScreen.length) return
    const loads = onScreen.map((img) => img.decode().catch(() => {}))
    void Promise.race(loads).then(() => measure('grid: enter → first cover', 'grid:enter'))
    void Promise.all(loads).then(() => measure('grid: enter → visible covers', 'grid:enter'))
  }, [shown])
  return (
    <>
      {plays && (plays.note || plays.unmatched.length > 0) && <PlaysNote plays={plays} />}
      {sorted && <AlbumGrid albums={sorted} />}
      <Status
        error={sorted ? undefined : error}
        onRetry={retry}
        loading={!sorted && !error}
        empty={sorted && !sorted.length ? (sort === 'unlistened' ? 'Nothing left: every album with 2 or more tracks has a rating.' : sort === 'picks' ? 'No staff picks yet. An admin can add one from any album page.' : 'No albums yet. Check that MUSIC_DIR points at your collection and the scan has finished.') : undefined}
      />
    </>
  )
}

/** Where "Most played" counts come from, and which albums in the history matched nothing. */
function PlaysNote({ plays }: { plays: PlayCounts }) {
  return (
    <div className={s.playsNote}>
      {plays.note && <p>{plays.note}</p>}
      {plays.unmatched.length > 0 && (
        <details>
          <summary>{plays.unmatched.length} albums you played are not in the library</summary>
          <ul className={s.importList}>
            {[...plays.unmatched]
              .sort((a, b) => b.playcount - a.playcount)
              .map((u, i) => (
                <li key={i}>
                  {u.playcount} <span className={s.faint}>·</span> {u.artist} — {u.name}
                </li>
              ))}
          </ul>
        </details>
      )}
    </div>
  )
}
