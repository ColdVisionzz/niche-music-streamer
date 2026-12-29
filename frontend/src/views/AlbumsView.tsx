import { useEffect, useMemo, useState } from 'react'
import { useLibrary } from '../lib/library'
import { changeLater, laterStore, shelf } from '../lib/later'
import { listenedStore } from '../lib/listened'
import { picksStore } from '../lib/picks'
import { ratingsStore } from '../lib/ratings'
import { usePlayCounts, type PlayCounts } from '../lib/playcounts'
import { rekeyAll } from '../lib/albumState'
import { useApp } from '../AppContext'
import { ALBUM_SORTS, parseSort, sortAlbums, type AlbumSort } from '../lib/sort'
import { facetAlbums, parseAlbumFilter } from '../lib/facets'
import { useKeptAlbums } from '../lib/offline'
import { useScenes } from '../lib/useScenes'
import { navigate, setQuery, useQuery } from '../lib/router'
import { openRandomAlbum } from '../lib/randomAlbum'
import { usePlayer } from '../player/PlayerContext'
import { mark, measure } from '../lib/perf'
import * as I from '../components/Icons'
import { AlbumGrid } from '../components/AlbumGrid'
import { ListControls, useOrder, type Order } from '../components/ListControls'
import { WishLine } from '../components/WishLine'
import { Status } from '../components/Status'
import { useIsAdmin } from '../lib/admin'
import { buildPlaceholders } from '../lib/placeholders'
import s from '../components/Library.module.css'
import shell from '../components/Shell.module.css'

const AZ: [string, string] = ['a–z', 'z–a']
const ORDERS: Record<AlbumSort, Omit<Order<AlbumSort>, 'key'>> = {
  picks: { label: 'staff picks', ways: ['latest first', 'earliest first'] },
  artist: { label: 'album artist', ways: AZ },
  played: { label: 'plays', ways: ['most first', 'fewest first'] },
  rating: { label: 'rating', ways: ['best first', 'worst first'] },
  unlistened: { label: 'unlistened', ways: AZ },
  random: { label: 'random' },
  year: { label: 'year', ways: ['newest first', 'oldest first'] },
  newest: { label: 'added', ways: ['latest first', 'earliest first'] },
  title: { label: 'title', ways: AZ },
}
const SORTS = ALBUM_SORTS.map((key) => ({ key, ...ORDERS[key] }))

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
  const { sort, reverse, choose } = useOrder('niche.albumSort', parseSort)
  // a mark per sort, taken in render so it lands before the grid's first draw.
  useMemo(() => mark('grid:enter'), [sort, reverse])
  const { niche } = useApp()
  const isAdmin = useIsAdmin()
  const library = useLibrary()
  // Loaded so stored listened entries still follow a retag, though nothing shows them now.
  const listened = listenedStore.use()
  const ratings = ratingsStore.use()
  const picks = picksStore.use()
  // ?shelf=1: only what is on the shelf to hear later.
  const params = useQuery()
  const onShelf = params.has('shelf')
  const byRating = sort === 'rating' || sort === 'unlistened'
  const plays = usePlayCounts(library.albums, sort === 'played')
  useEffect(() => {
    // Rekey writes the shared files, which only admins may change.
    if (isAdmin && library.albums && library.fresh && listened.albums && ratings.albums && picks.albums) void rekeyAll(niche, library.albums, [listenedStore, ratingsStore, picksStore])
    if (isAdmin && library.albums) void buildPlaceholders(niche, library.albums.flatMap((a) => (a.coverArt ? [a.coverArt] : [])))
  }, [isAdmin, niche, library.albums, library.fresh, listened.albums, ratings.albums, picks.albums])
  // Ratings are a dependency only for the modes that use them, so rating an album elsewhere
  // doesn't reshuffle Random. Rating an album drops it from Unlistened at once.
  const ratingsDep = byRating ? ratings.albums : undefined
  const picksDep = sort === 'picks' ? picks.albums : undefined
  const sorted = useMemo(() => {
    if (!library.albums) return undefined
    if (sort === 'played') return plays && sortAlbums(library.albums, sort, plays.counts, undefined, undefined, reverse)
    if (sort === 'picks') return picksDep && sortAlbums(library.albums, sort, undefined, undefined, new Map(Object.entries(picksDep).map(([id, e]) => [id, e.at])), reverse)
    if (!byRating) return sortAlbums(library.albums, sort, undefined, undefined, undefined, reverse)
    if (!ratingsDep) return undefined
    const stars = new Map(Object.entries(ratingsDep).map(([id, e]) => [id, e.rating]))
    return sortAlbums(library.albums, sort, undefined, stars, undefined, reverse)
  }, [library.albums, sort, reverse, byRating, ratingsDep, picksDep, plays])
  const later = laterStore.use()
  const error = library.error ?? (onShelf && !later.albums ? later.error : undefined) ?? (byRating ? ratings.error : sort === 'picks' ? picks.error : undefined)
  const retry = () => (library.error ? library.retry() : onShelf && !later.albums ? later.retry() : sort === 'picks' ? picks.retry() : ratings.retry())
  // The filter lives in the URL, so Back and a shared link keep it.
  const filter = parseAlbumFilter(params)
  const [open, setOpen] = useState(false)
  const scenes = useScenes(open || !!filter.scene)
  // ?downloaded=1: only the albums chosen to be on this device.
  const onDevice = useKeptAlbums()
  const downloaded = params.has('downloaded')
  const anyDownloaded = [...onDevice.values()].some((x) => x.chosen)
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setQuery(next, true)
  }
  const kept = useMemo(() => (onShelf && later.albums && library.albums ? shelf(later.albums, library.albums, []) : undefined), [onShelf, later.albums, library.albums])
  const among = useMemo(() => {
    const here = downloaded ? sorted?.filter((a) => onDevice.get(a.id)?.chosen) : sorted
    if (!onShelf) return here
    const ids = kept && new Set(kept.items.map((i) => i.album.id))
    return ids && here?.filter((a) => ids.has(a.id))
  }, [onShelf, kept, sorted, downloaded, downloaded && onDevice])
  // A chosen scene waits for the scenes rather than say that nothing matches.
  const faceted = useMemo(
    () => (filter.scene && !scenes ? undefined : among && facetAlbums(among, { q: filter.q, genre: filter.genre, scene: filter.scene, decade: filter.decade }, scenes?.ofAlbum)),
    [among, filter.q, filter.genre, filter.scene, filter.decade, scenes],
  )
  const filtering = !!(onShelf || downloaded || filter.q.trim() || filter.genre || filter.scene || filter.decade !== undefined)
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
  }, [shown, sort, reverse])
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
      <ListControls
        what="albums"
        orders={SORTS}
        sort={sort}
        reverse={reverse}
        onOrder={choose}
        toggles={[
          ...(anyDownloaded || downloaded ? [{ key: 'downloaded', label: 'downloaded', icon: <I.Keep filled={downloaded} />, on: downloaded, quick: true, onToggle: () => set('downloaded', downloaded ? '' : '1') }] : []),
          { key: 'shelf', label: 'for later', icon: <I.Later filled={onShelf} />, on: onShelf, onToggle: () => set('shelf', onShelf ? '' : '1') },
        ]}
        choices={[
          { name: 'decade', facets: faceted?.decades ?? [], chosen: filter.decade, onChoose: (v) => set('decade', v) },
          { name: 'scene', facets: faceted?.scenes ?? [], chosen: filter.scene || undefined, waiting: !scenes, onChoose: (v) => set('scene', v) },
        ]}
        text={[...(filter.q.trim() ? [{ label: `“${filter.q.trim()}”`, onClear: () => set('q', '') }] : []), ...(filter.genre ? [{ label: filter.genre, onClear: () => set('genre', '') }] : [])]}
        open={open}
        onOpen={setOpen}
        onClear={() => setQuery(new URLSearchParams(), true)}
      />
      {kept && library.fresh && kept.gone.length > 0 && (
        <p className={s.pageSub}>
          {kept.gone.length === 1 ? '1 album on your shelf is' : `${kept.gone.length} albums on your shelf are`} no longer in the library.{' '}
          <button className="link-button" onClick={() => kept.gone.forEach((id) => void changeLater(niche, id, undefined))}>
            take {kept.gone.length === 1 ? 'it' : 'them'} off
          </button>
        </p>
      )}
      {/* Keyed: a new sort draws its grid afresh, in chunks; a new filter keeps it. */}
      {faceted && faceted.albums.length > 0 && <AlbumGrid key={sort + reverse} albums={faceted.albums} />}
      {faceted && !faceted.albums.length && sorted?.length && filtering ? (
        <div className={s.status}>
          <p>
            {onShelf && !downloaded && !among?.length ? 'your shelf is empty: the hourglass on an album puts it there. ' : downloaded && !among?.length ? 'none of these are downloaded: the ↓ on an album does that. ' : 'no albums match. '}
            <button className="btn" onClick={() => setQuery(new URLSearchParams(), true)}>
              {onShelf ? 'all albums' : 'clear filters'}
            </button>
          </p>
        </div>
      ) : null}
      {!!library.albums?.length && faceted && <WishLine album={filter.q.trim()} />}
      <Status
        error={faceted ? undefined : error}
        onRetry={retry}
        loading={!faceted && !error}
        empty={sorted && !sorted.length ? (sort === 'unlistened' ? 'nothing left: every album with 2 or more tracks has a rating.' : sort === 'picks' ? 'no staff picks yet. an admin can add one from any album page.' : 'no albums yet. Check that MUSIC_DIR points at your collection and the scan has finished.') : undefined}
      />
    </section>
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
