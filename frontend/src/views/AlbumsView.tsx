import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLibrary } from '../lib/library'
import { listenedStore } from '../lib/listened'
import { picksStore } from '../lib/picks'
import { ratingsStore } from '../lib/ratings'
import { usePlayCounts, type PlayCounts } from '../lib/playcounts'
import { rekeyAll } from '../lib/albumState'
import { useApp } from '../AppContext'
import { ALBUM_SORTS, parseSort, sortAlbums, type AlbumSort } from '../lib/sort'
import { facetAlbums, parseAlbumFilter, type AlbumFilter, type Facet } from '../lib/facets'
import { navigate, setQuery, useQuery } from '../lib/router'
import { openRandomAlbum } from '../lib/randomAlbum'
import { usePlayer } from '../player/PlayerContext'
import { cx } from '../lib/format'
import { mark, measure } from '../lib/perf'
import { AlbumGrid } from '../components/AlbumGrid'
import { Status } from '../components/Status'
import { useIsAdmin } from '../lib/admin'
import { buildPlaceholders } from '../lib/placeholders'
import s from '../components/Library.module.css'
import shell from '../components/Shell.module.css'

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
      <header className={cx(s.pageHead, s.songsHead)}>
        <h1 className={s.pageTitle}>albums</h1>
        {/* The first Tab stop after the heading, which a page change focuses: past the sorts and chips to the album focused last, like the shell's skip link. */}
        <a
          className={shell.skip}
          href="#main"
          onClick={(e) => {
            e.preventDefault()
            document.querySelector<HTMLElement>(`.${s.grid} [tabindex="0"]`)?.focus()
          }}
        >
          skip to albums
        </a>
        <RandomAlbum />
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

/** opens a random album, weighted toward the unplayed and long unplayed; Shift+click plays it too. */
function RandomAlbum() {
  const { client, notify } = useApp()
  const player = usePlayer()
  return (
    <button
      className={cx('btn', s.randomAlbum)}
      title="open a random album · shift+click plays it"
      onClick={(e) => {
        const said = openRandomAlbum(navigate, e.shiftKey ? { client, player } : undefined)
        if (said) notify(said)
      }}
    >
      random album
    </button>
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
  // The filter lives in the URL, so Back and a shared link keep it. Typing is deferred:
  // 500 cards re-render on each keystroke.
  const filter = parseAlbumFilter(useQuery())
  const q = useDeferredValue(filter.q)
  const faceted = useMemo(() => sorted && facetAlbums(sorted, { q, genre: filter.genre, decade: filter.decade }), [sorted, q, filter.genre, filter.decade])
  const filtering = !!(filter.q.trim() || filter.genre || filter.decade !== undefined)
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
      <AlbumFilters filter={filter} faceted={faceted} total={sorted?.length} />
      {faceted && faceted.albums.length > 0 && <AlbumGrid albums={faceted.albums} />}
      {faceted && !faceted.albums.length && sorted?.length && filtering ? (
        <div className={s.status}>
          <p>
            no albums match.{' '}
            <button className="btn" onClick={() => setQuery(new URLSearchParams(), true)}>
              clear filters
            </button>
          </p>
        </div>
      ) : null}
      <Status
        error={sorted ? undefined : error}
        onRetry={retry}
        loading={!sorted && !error}
        empty={sorted && !sorted.length ? (sort === 'unlistened' ? 'Nothing left: every album with 2 or more tracks has a rating.' : sort === 'picks' ? 'No staff picks yet. An admin can add one from any album page.' : 'No albums yet. Check that MUSIC_DIR points at your collection and the scan has finished.') : undefined}
      />
    </>
  )
}

const TOP_GENRES = 12

/** The filter field and the genre and decade chips; each chip is a history entry, typing is not. */
function AlbumFilters({ filter, faceted, total }: { filter: AlbumFilter; faceted?: ReturnType<typeof facetAlbums>; total?: number }) {
  const params = useQuery()
  const [more, setMore] = useState(false)
  const set = (key: string, value: string, push: boolean) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setQuery(next, push)
  }
  const active = !!(filter.q || filter.genre || filter.decade !== undefined)
  const genres = faceted?.genres ?? []
  // A chosen genre past the top ones still shows, so a shared link doesn't look unfiltered.
  const shownGenres = more ? genres : genres.filter((g, i) => i < TOP_GENRES || g.key === filter.genre)
  const chips = <K extends string | number>(name: string, facets: Facet<K>[], chosen: K | undefined, extra?: ReactNode) =>
    facets.length > 0 && (
      <div className={s.chipRow}>
        <span className="label">{name}</span>
        <div className={s.segmented} role="group" aria-label={`Filter by ${name}`}>
          {facets.map((f) => (
            <button key={f.key} aria-pressed={f.key === chosen} onClick={() => set(name, f.key === chosen ? '' : String(f.key), true)}>
              {f.label} <span className={s.chipCount}>{f.count}</span>
            </button>
          ))}
          {extra}
        </div>
      </div>
    )
  return (
    <div className={s.albumFilters}>
      <div className={s.filterRow}>
        <label className={s.songsFilter}>
          <span className="label">filter</span>
          <input type="search" value={filter.q} onChange={(e) => set('q', e.target.value, false)} placeholder="album, artist…" autoComplete="off" spellCheck={false} />
        </label>
        <span className={s.filterCount}>{faceted && total !== undefined ? `${active ? `${faceted.albums.length.toLocaleString()} of ` : ''}${total.toLocaleString()} albums` : '\u00a0'}</span>
        {active && (
          <button className={cx('icon-button', s.filterClear)} aria-label="Clear filters" title="clear filters" onClick={() => setQuery(new URLSearchParams(), true)}>
            ×
          </button>
        )}
      </div>
      {chips(
        'genre',
        shownGenres,
        filter.genre || undefined,
        (more || genres.length > shownGenres.length) && (
          <button aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'fewer' : `+${genres.length - shownGenres.length} more`}
          </button>
        ),
      )}
      {chips('decade', faceted?.decades ?? [], filter.decade)}
    </div>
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
