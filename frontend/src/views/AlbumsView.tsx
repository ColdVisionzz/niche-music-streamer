import { useEffect, useMemo, useState } from 'react'
import { useLibrary } from '../lib/library'
import { listenedStore, useListened } from '../lib/listened'
import { ratingsStore } from '../lib/ratings'
import { usePlayCounts, type PlayCounts } from '../lib/playcounts'
import { rekeyAll } from '../lib/albumState'
import { useApp } from '../AppContext'
import { sortAlbums, type AlbumSort } from '../lib/sort'
import { mark, measure } from '../lib/perf'
import { AlbumGrid } from '../components/AlbumGrid'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

const SORTS: Array<[AlbumSort, string]> = [
  ['artist', 'Album artist'],
  ['played', 'Most played'],
  ['random', 'Random'],
  ['unlistened', 'Unlistened'],
  ['newest', 'Recently added'],
  ['title', 'A–Z'],
]

// Values saved by earlier versions, which used the Subsonic list types as keys.
const OLD_SORTS: Record<string, AlbumSort> = { alphabeticalByArtist: 'artist', frequent: 'played', alphabeticalByName: 'title' }

function storedSort(): AlbumSort {
  const v = localStorage.getItem('niche.albumSort') ?? ''
  return SORTS.find(([key]) => key === v)?.[0] ?? OLD_SORTS[v] ?? 'artist'
}

export function AlbumsView() {
  const [sort, setSort] = useState(storedSort)
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>albums</h1>
        <div className={s.segmented} role="group" aria-label="Sort albums">
          {SORTS.map(([key, label]) => (
            <button
              key={key}
              aria-pressed={sort === key}
              onClick={() => {
                localStorage.setItem('niche.albumSort', key)
                setSort(key)
              }}
            >
              {label}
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
  const library = useLibrary()
  const listened = useListened()
  const ratings = ratingsStore.use()
  const unlistened = sort === 'unlistened'
  const plays = usePlayCounts(library.albums, sort === 'played')
  useEffect(() => {
    if (library.albums && listened.albums && ratings.albums) void rekeyAll(niche, library.albums, [listenedStore, ratingsStore])
  }, [niche, library.albums, listened.albums, ratings.albums])
  // The listened map is a dependency only for "unlistened", so marking an album elsewhere
  // doesn't reshuffle Random.
  const listenedDep = unlistened ? listened.albums : undefined
  const sorted = useMemo(() => {
    if (!library.albums) return undefined
    if (sort === 'played') return plays && sortAlbums(library.albums, sort, plays.counts)
    if (!unlistened) return sortAlbums(library.albums, sort)
    if (!listenedDep) return undefined
    return sortAlbums(library.albums, 'artist').filter((a) => !Object.hasOwn(listenedDep, a.id))
  }, [library.albums, sort, unlistened, listenedDep, plays])
  const error = library.error ?? (unlistened ? listened.error : undefined)
  const retry = () => (library.error ? library.retry() : listened.retry())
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
      {plays && <PlaysNote plays={plays} />}
      {sorted && <AlbumGrid albums={sorted} />}
      <Status
        error={sorted ? undefined : error}
        onRetry={retry}
        loading={!sorted && !error}
        empty={sorted && !sorted.length ? (unlistened ? 'Nothing left: every album is marked as listened.' : 'No albums yet. Check that MUSIC_DIR points at your collection and the scan has finished.') : undefined}
      />
    </>
  )
}

/** Where "Most played" counts come from, and which Last.fm albums matched nothing. */
function PlaysNote({ plays }: { plays: PlayCounts }) {
  const when = plays.fetchedAt && new Date(plays.fetchedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className={s.playsNote}>
      {plays.source === 'lastfm' ? <p>scrobbles from Last.fm{when ? `, fetched ${when}` : ''}.</p> : null}
      {plays.note && <p>{plays.note}</p>}
      {plays.unmatched.length > 0 && (
        <details>
          <summary>{plays.unmatched.length} Last.fm albums not found in the library</summary>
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
