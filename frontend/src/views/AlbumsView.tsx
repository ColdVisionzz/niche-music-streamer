import { useDeferredValue, useEffect, useMemo, useState } from 'react'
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
import * as I from '../components/Icons'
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

/** Lines shortening downwards: the sort picker's mark, drawn like Icons.tsx. */
export const SortIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M4 7h16M4 12h11M4 17h6" />
  </svg>
)

/** opens a random album, weighted toward the unplayed and long unplayed; Shift+click plays it too. */
function RandomAlbum() {
  const { client, notify } = useApp()
  const player = usePlayer()
  return (
    <button
      className="btn"
      title="open a random album · shift+click plays it"
      onClick={(e) => {
        const said = openRandomAlbum(navigate, e.shiftKey ? { client, player } : undefined)
        if (said) notify(said)
      }}
    >
      <I.Shuffle /> random album
    </button>
  )
}

export function AlbumsView() {
  const [sort, setSort] = useState(() => parseSort(localStorage.getItem('niche.albumSort')))
  // a mark per sort, taken in render so it lands before the grid's first draw.
  useMemo(() => mark('grid:enter'), [sort])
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
  }, [shown, sort])
  const total = sorted?.length
  return (
    <section>
      <header className={s.pageHead}>
        <div>
          <h1 className={s.pageTitle}>albums</h1>
          <p className={s.pageSub}>{faceted && total !== undefined ? `${filtering ? `${faceted.albums.length.toLocaleString()} of ` : ''}${total.toLocaleString()} albums` : '\u00a0'}</p>
        </div>
        {/* The first Tab stop after the heading, which a page change focuses: past the toolbar to the album focused last, like the shell's skip link. */}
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
      </header>
      {plays && (plays.note || plays.unmatched.length > 0) && <PlaysNote plays={plays} />}
      <AlbumFilters filter={filter} faceted={faceted} sort={sort} setSort={setSort} />
      {/* Keyed: a new sort draws its grid afresh, in chunks; a new filter keeps it. */}
      {faceted && faceted.albums.length > 0 && <AlbumGrid key={sort} albums={faceted.albums} />}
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
    </section>
  )
}

/**
 * The toolbar: the filter field, then sort, genre and decade as chips that open a native picker. A chosen genre or decade is a history entry, typing is not.
 */
function AlbumFilters({ filter, faceted, sort, setSort }: { filter: AlbumFilter; faceted?: ReturnType<typeof facetAlbums>; sort: AlbumSort; setSort: (sort: AlbumSort) => void }) {
  const params = useQuery()
  const set = (key: string, value: string, push: boolean) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setQuery(next, push)
  }
  const active = !!(filter.q || filter.genre || filter.decade !== undefined)
  // The first option is the chip's name, so an unset picker reads "genre ▾"; a chosen one is filled.
  const picker = <K extends string | number>(name: string, facets: Facet<K>[], chosen: K | undefined) =>
    (facets.length > 0 || chosen !== undefined) && (
      <label className={cx(s.select, chosen !== undefined && s.selectOn)}>
        <span className="sr-only">Filter by {name}</span>
        <select value={chosen ?? ''} onChange={(e) => set(name, e.target.value, true)}>
          <option value="">{chosen === undefined ? name : `any ${name}`}</option>
          {/* A chosen value the facets no longer list (a shared link) still shows. */}
          {chosen !== undefined && !facets.some((f) => f.key === chosen) && <option value={chosen}>{chosen}</option>}
          {facets.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label} · {f.count}
            </option>
          ))}
        </select>
        <I.Down />
      </label>
    )
  return (
    <div className={s.toolbar}>
      <label className={s.search}>
        <I.Search />
        <input type="search" aria-label="Filter albums" value={filter.q} onChange={(e) => set('q', e.target.value, false)} placeholder="filter by album or artist" autoComplete="off" spellCheck={false} />
      </label>
      <div className={s.toolbarChips}>
        <label className={s.select}>
          <SortIcon />
          <span className="sr-only">Sort albums</span>
          <select
            value={sort}
            onChange={(e) => {
              const key = e.target.value as AlbumSort
              localStorage.setItem('niche.albumSort', key)
              setSort(key)
            }}
          >
            {ALBUM_SORTS.map((key) => (
              <option key={key} value={key}>
                {LABELS[key]}
              </option>
            ))}
          </select>
          <I.Down />
        </label>
        {picker('genre', faceted?.genres ?? [], filter.genre || undefined)}
        {picker('decade', faceted?.decades ?? [], filter.decade)}
        {active && (
          <button className="chip" onClick={() => setQuery(new URLSearchParams(), true)}>
            <I.Close /> clear
          </button>
        )}
      </div>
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
