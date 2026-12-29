import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { Song } from '../api/subsonic'
import { useAllSongs } from '../lib/songs'
import { setQuery as setUrlQuery, useQuery } from '../lib/router'
import { facetSongs, parseSongFilter } from '../lib/songFilter'
import { useLibrary } from '../lib/library'
import { useHearts } from '../lib/hearts'
import { useTrackStats } from '../lib/playcounts'
import { parseSongSort, shuffled, SONG_SORTS, sortSongs, type SongSort } from '../lib/sort'
import { fuzzy } from '../lib/fuzzy'
import { formatListenedShort } from '../lib/format'
import { usePlayer } from '../player/PlayerContext'
import { TrackList } from '../components/TrackList'
import { ListControls, useOrder, type Order } from '../components/ListControls'
import { useKeptSongs } from '../lib/offline'
import { useSame } from '../lib/useSame'
import { useScenes } from '../lib/useScenes'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import { KeepButton } from '../components/Keep'
import s from '../components/Library.module.css'

const ORDERS: Record<SongSort, Omit<Order<SongSort>, 'key'>> = {
  title: { label: 'title', ways: ['a–z', 'z–a'] },
  added: { label: 'added', ways: ['latest first', 'earliest first'] },
  listened: { label: 'time listened', ways: ['most first', 'least first'] },
  scrobbles: { label: 'plays', ways: ['most first', 'fewest first'] },
  length: { label: 'length', ways: ['longest first', 'shortest first'] },
  liked: { label: 'when liked', ways: ['latest first', 'earliest first'] },
}

const num = (n: number) => n.toLocaleString()
// The whole library, sorted in memory, filtered as you type and shuffled whole.
export function SongsView() {
  const p = usePlayer()
  const { sort, reverse: turned, choose } = useOrder('niche.songSort', parseSongSort)
  // Only hearted songs: #/songs?liked=1, so home can link to it and Back undoes it.
  const params = useQuery()
  const query = params.get('q') ?? ''
  // Genre, decade and when it was last heard, in the URL too: Back undoes a chip.
  const filter = parseSongFilter(params)
  const liked = params.get('liked') === '1'
  // It used to stick in storage; the URL holds it now, taken over once from there.
  useEffect(() => {
    if (localStorage.getItem('niche.songsLiked') === '1' && !params.has('liked')) setUrlQuery(new URLSearchParams([...params, ['liked', '1']]), false)
    localStorage.removeItem('niche.songsLiked')
  }, [])
  // "Recently liked" is only offered among liked songs; elsewhere a saved one reads as a–z.
  const by = sort === 'liked' && !liked ? 'title' : sort
  const reverse = turned && by === sort
  const [open, setOpen] = useState(false)
  const scenes = useScenes(open || !!filter.scene)
  // ?downloaded=1: only what plays without a connection.
  const onDevice = useKeptSongs()
  const downloaded = params.has('downloaded')
  const hearts = useHearts().songs
  const q = useDeferredValue(query.trim()) // the field stays responsive; matching 6,000 songs takes ~45 ms
  const { songs, error, retry } = useAllSongs()
  const stats = useTrackStats()
  const plays = useMemo(() => stats && ((x: Song) => stats(x).plays), [stats])
  const { albums, error: noAlbums } = useLibrary()
  const byId = useMemo(() => new Map(albums?.map((a) => [a.id, a])), [albums])
  // Title and added order need no counts; the other modes wait for them rather than jump once they load.
  const countless = by === 'title' || by === 'added' || by === 'liked'
  const counts = countless ? undefined : plays
  // Liked order sorts the hearts themselves: they carry when each was liked, the library's copies may not.
  const base = useMemo(() => (by === 'liked' ? hearts && Object.values(hearts) : songs), [by, hearts, songs])
  const sorted = useMemo(
    () => (base && (countless || counts) ? sortSongs(base, by, counts ?? (() => 0), reverse) : undefined),
    [base, by, reverse, countless, counts],
  )
  // The search overlay's matcher, over the same text a row shows.
  const found = useMemo(
    () => (liked && !hearts ? undefined : sorted?.filter((x) => (!liked || hearts![x.id]) && (!downloaded || onDevice[x.id]) && (!q || fuzzy(q, `${x.title} ${x.artist} ${x.album}`)))),
    [sorted, q, liked, hearts, downloaded, downloaded && onDevice],
  )
  const faceted = useMemo(
    () => found && facetSongs(found, { genre: filter.genre, scene: filter.scene, decade: filter.decade, heard: filter.heard }, byId, stats, Date.now() / 1000, scenes?.ofAlbum),
    [found, filter.genre, filter.scene, filter.decade, filter.heard, byId, stats, scenes],
  )
  // A chosen "heard" waits for the plays, and a scene for the scenes, rather than say that nothing matches.
  const list = useSame((filter.heard && !stats) || (filter.scene && !scenes) ? undefined : faceted?.songs)
  const filtering = !!(q || liked || downloaded || filter.genre || filter.scene || filter.decade !== undefined || filter.heard)
  function set(key: string, value: string, push: boolean) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setUrlQuery(next, push)
  }
  const seconds = useMemo(() => list?.reduce((t, x) => t + (x.duration || 0), 0) ?? 0, [list])

  return (
    <section>
      <header className={s.pageHead}>
        <div>
          <h1 className={s.pageTitle}>songs</h1>
          <p className={s.pageSub}>
            {songs && list ? [`${filtering ? `${num(list.length)} of ` : ''}${num(songs.length)} songs`, formatListenedShort(seconds)].filter(Boolean).join(' · ') : '\u00a0'}
          </p>
        </div>
        <div className={s.headActions}>
        {liked && <KeepButton of="liked" />}
        {/* The whole sorted, filtered list, not only the rows rendered so far. */}
        <button className="btn btn-primary" disabled={!list?.length} onClick={() => list && p.playSongs(shuffled(list))}>
          <I.Shuffle /> {filtering ? 'shuffle these' : 'shuffle all'}
        </button>
        </div>
      </header>
      <ListControls
        what="songs"
        orders={SONG_SORTS.filter((key) => key !== 'liked' || liked).map((key) => ({ key, ...ORDERS[key] }))}
        sort={by}
        reverse={reverse}
        onOrder={choose}
        toggles={[
          { key: 'liked', label: 'liked', icon: <I.Heart filled={liked} />, on: liked, quick: true, onToggle: () => set('liked', liked ? '' : '1', true) },
          ...(downloaded || Object.keys(onDevice).length ? [{ key: 'downloaded', label: 'downloaded', icon: <I.Keep filled={downloaded} />, on: downloaded, quick: true, onToggle: () => set('downloaded', downloaded ? '' : '1', true) }] : []),
        ]}
        choices={[
          { name: 'heard', facets: faceted?.heard ?? [], chosen: filter.heard, onChoose: (v) => set('heard', v, true) },
          { name: 'decade', facets: faceted?.decades ?? [], chosen: filter.decade, onChoose: (v) => set('decade', v, true) },
          { name: 'scene', facets: faceted?.scenes ?? [], chosen: filter.scene || undefined, waiting: !scenes && !noAlbums, onChoose: (v) => set('scene', v, true) },
        ]}
        text={filter.genre ? [{ label: filter.genre, onClear: () => set('genre', '', true) }] : []}
        open={open}
        onOpen={setOpen}
        onClear={() => setUrlQuery(new URLSearchParams(), true)}
      >
        <label className={s.search}>
          <I.Search />
          <input type="search" aria-label="Filter songs" value={query} onChange={(e) => set('q', e.target.value, false)} placeholder="filter by title, artist or album" autoComplete="off" spellCheck={false} />
        </label>
      </ListControls>
      {list && <SongRows key={`${by}\n${reverse}\n${q}\n${liked}\n${downloaded}\n${filter.genre}\n${filter.scene}\n${filter.decade}\n${filter.heard}`} songs={list} />}
      <Status
        error={list ? undefined : error}
        onRetry={retry}
        loading={!list && !error}
        empty={list && !list.length ? (q ? `nothing matches “${q}”.` : filter.genre || filter.scene || filter.decade !== undefined || filter.heard ? 'no songs match.' : downloaded ? (liked ? 'none of your liked songs are downloaded.' : 'nothing downloaded yet: the ↓ on an album does that.') : liked ? 'no liked songs yet: ♥ one and it shows here.' : 'no songs yet.') : undefined}
      />
    </section>
  )
}

const STEP = 200 // rows rendered at a time: several thousand at once would be slow

const SongRows = memo(function SongRows({ songs }: { songs: Song[] }) {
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
})
