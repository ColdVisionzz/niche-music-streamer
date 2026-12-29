import { useDeferredValue, useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useArtistIndex, useLibrary, type LibraryArtist } from '../lib/library'
import { arrangeArtists, artistPlays, latelyPlayed, parseArtistSort, type ArtistPlays, type ArtistSort } from '../lib/artists'
import { countsFor } from '../lib/playcounts'
import { ago, resolvePlays } from '../lib/home'
import { usePlayHistory } from '../lib/scrobbles'
import { href, setQuery, useQuery } from '../lib/router'
import { formatPlays, plural } from '../lib/format'
import { shuffled } from '../lib/sort'
import { Status } from '../components/Status'
import { Cover, GRID_COVER } from '../components/Cover'
import { ListControls, useOrder, type Order } from '../components/ListControls'
import { useScenes } from '../lib/useScenes'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const jump = (letter: string, smooth: boolean) => document.getElementById(`ix-${letter}`)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant' })

const ORDERS: Order<ArtistSort>[] = [
  { key: 'name', label: 'name', ways: ['a–z', 'z–a'] },
  { key: 'played', label: 'plays', ways: ['most first', 'fewest first'] },
  { key: 'heard', label: 'last heard', ways: ['latest first', 'longest ago first'] },
  { key: 'albums', label: 'albums', ways: ['most first', 'fewest first'] },
  { key: 'added', label: 'added', ways: ['latest first', 'earliest first'] },
]
const FRONT = 8 // portraits in the front row
const FAN = 4 // covers beside a name

// An index like the back of a book: big letter, then names set in the display face, each with the
// spines of their albums. Drawn from the cached album list (useArtistIndex), so it shows on the
// first frame without getArtists; the plays follow in a background render.
export function ArtistsView() {
  const { index, error, retry } = useArtistIndex()
  const library = useLibrary().albums
  const history = usePlayHistory()
  const rows = useDeferredValue(history.rows)
  const { sort, reverse, choose } = useOrder('niche.artistSort', parseArtistSort)
  const params = useQuery()
  const query = params.get('q') ?? ''
  const q = useDeferredValue(query)
  const genre = (params.get('genre') ?? '').toLowerCase()
  const scene = (params.get('scene') ?? '').toLowerCase()
  const [open, setOpen] = useState(false)
  const scenes = useScenes(open || !!scene)
  const now = useMemo(() => Date.now() / 1000, [rows])
  const all = useMemo(() => index && [...index.values()], [index])
  const plays = useMemo(() => (all && library && rows ? artistPlays(all, resolvePlays(rows, countsFor(rows, library).ids), now) : undefined), [all, library, rows, now])
  const list = useMemo(() => (scene && !scenes ? undefined : all && arrangeArtists(all, { q, genre, scene, sort, reverse }, plays, scenes?.ofArtist)), [all, q, genre, scene, sort, reverse, plays, scenes])
  const front = useMemo(() => (all && plays ? latelyPlayed(all, plays, FRONT) : []), [all, plays])
  const filtering = !!(q.trim() || genre || scene)
  const groups = useMemo(() => {
    const out = new Map<string, LibraryArtist[]>()
    for (const a of (sort === 'name' && list?.artists) || []) {
      const had = out.get(a.letter)
      if (had) had.push(a)
      else out.set(a.letter, [a])
    }
    return out
  }, [list, sort])

  function set(key: string, value: string, push: boolean) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setQuery(next, push)
  }

  const needsPlays = !plays && (sort === 'played' || sort === 'heard')
  const waiting = needsPlays && !history.error
  return (
    <section className={sort === 'name' ? s.indexed : undefined}>
      <header className={s.pageHead}>
        <div>
          <h1 className={s.pageTitle}>artists</h1>
          <p className={s.pageSub}>{list ? `${filtering || list.artists.length !== index!.size ? `${list.artists.length.toLocaleString()} of ` : ''}${index!.size.toLocaleString()} artists${plays && plays.size < index!.size ? ` · ${plays.size.toLocaleString()} heard` : ''}` : '\u00a0'}</p>
        </div>
        <a className="btn" href={href('map')}>
          <I.Map /> map
        </a>
      </header>
      <ListControls
        what="artists"
        orders={ORDERS}
        sort={sort}
        reverse={reverse}
        onOrder={choose}
        choices={[{ name: 'scene', facets: list?.scenes ?? [], chosen: scene || undefined, waiting: !scenes && !error, onChoose: (v) => set('scene', v, true) }]}
        text={genre ? [{ label: genre, onClear: () => set('genre', '', true) }] : []}
        open={open}
        onOpen={setOpen}
        onClear={() => setQuery(new URLSearchParams(), true)}
      >
        <label className={s.search}>
          <I.Search />
          <input type="search" aria-label="Filter artists" value={query} onChange={(e) => set('q', e.target.value, false)} placeholder="filter by name" autoComplete="off" spellCheck={false} />
        </label>
      </ListControls>
      {needsPlays && history.error && <p className={s.playsNote}>your play history can’t be loaded ({history.error.message}): by name for now.</p>}
      {front.length > 2 && !filtering && sort === 'name' && <Front artists={front} plays={plays!} />}
      {sort === 'name' && index && (
        // Wide screens: a strip under the toolbar that sticks while scrolling. Phones: a column down the
        // right edge, as in a phone's contacts, that a finger can also slide along.
        <nav
          className={s.letters}
          data-fixed // on phones (lib/fade.ts)
          aria-label="Jump to letter"
          onPointerMove={(e) => {
            if (e.pointerType !== 'touch') return
            const l = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-letter]')?.dataset.letter
            if (l) jump(l, false)
          }}
        >
          {(reverse ? [...LETTERS].reverse() : LETTERS).map((l) =>
            groups.has(l) ? (
              <a key={l} href="#/artists" data-letter={l} onClick={(e) => (e.preventDefault(), jump(l, true))}>
                {l}
              </a>
            ) : (
              <span key={l} aria-hidden="true">
                {l}
              </span>
            ),
          )}
        </nav>
      )}
      <Status
        error={index ? undefined : error}
        loading={(!index && !error) || (!!index && (waiting || !list))}
        onRetry={retry}
        empty={index && !index.size ? 'no artists yet.' : list && !waiting && !list.artists.length ? (filtering ? 'no artists match.' : 'nobody yet: play something and they show here.') : undefined}
      />
      {[...groups].map(([letter, artists]) => (
        <section key={letter} id={`ix-${letter}`} className={s.indexGroup}>
          <h2 className={s.indexLetter}>{letter}</h2>
          <ul className={s.indexList}>
            {artists.map((a) => (
              <Row key={a.id} artist={a} plays={plays?.get(a.id)} />
            ))}
          </ul>
        </section>
      ))}
      {sort !== 'name' && !waiting && (
        <ol className={s.artistRanks}>
          {list?.artists.map((a, i) => (
            <Row key={a.id} artist={a} plays={plays?.get(a.id)} rank={!reverse && (sort === 'played' || sort === 'albums') ? i + 1 : undefined} heard={sort === 'heard' ? now : undefined} />
          ))}
        </ol>
      )}
    </section>
  )
}

/** Plays everything by an artist, shuffled. */
function usePlayArtist() {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  return async (a: LibraryArtist) => {
    try {
      playSongs(shuffled((await Promise.all(a.albums.map((al) => client.getAlbum(al.id)))).flatMap((al) => al.song)))
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load albums', 'error')
    }
  }
}

/** Who you play most these days, by their pictures. */
function Front({ artists, plays }: { artists: LibraryArtist[]; plays: Map<string, ArtistPlays> }) {
  const play = usePlayArtist()
  return (
    <section className={s.front} aria-labelledby="front-head">
      <h2 id="front-head" className="section-title">
        lately <span>most played in two months</span>
      </h2>
      <ul className={s.frontList}>
        {artists.map((a) => (
          <li key={a.id}>
            <a href={href('artist', a.id)}>
              <Cover id={`ar-${a.id}`} size={GRID_COVER} className={s.frontArt} />
              <span className={s.frontName}>{a.name}</span>
              <span className={s.frontPlays}>{formatPlays(plays.get(a.id)!.lately)}</span>
            </a>
            <button className={s.frontPlay} aria-label={`Shuffle ${a.name}`} title="shuffle" onClick={() => play(a)}>
              <I.Play />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Row({ artist: a, plays, rank, heard }: { artist: LibraryArtist; plays?: ArtistPlays; rank?: number; /** Say when, against this now, instead of how often. */ heard?: number }) {
  const play = usePlayArtist()
  return (
    <li className={s.artistRow}>
      <a href={href('artist', a.id)}>
        {rank !== undefined && <span className={s.artistRank}>{String(rank).padStart(2, '0')}</span>}
        {/* The newest album's cover, at the grid size the library warm-up cached: an artist
            image would be one cold fetch per row. Decorative: the name is the link text. */}
        <Cover id={a.albums[0]!.coverArt} size={40} className={s.artistThumb} />
        <span className={s.indexText}>
          <span className={s.indexName}>{a.name}</span>
          <span>{[plural(a.albums.length, 'album'), plays && (heard !== undefined ? ago(plays.last, heard) : formatPlays(plays.plays))].filter(Boolean).join(' · ')}</span>
        </span>
        {/* Their other albums, newest first, overlapped like records in a crate. */}
        {a.albums.length > 1 && (
          <span className={s.fan} aria-hidden="true">
            {a.albums.slice(1, 1 + FAN).map((al) => (
              <Cover key={al.id} id={al.coverArt} size={40} />
            ))}
          </span>
        )}
      </a>
      <button className={`icon-button ${s.artistPlay}`} aria-label={`Shuffle ${a.name}`} title="shuffle" onClick={() => play(a)}>
        <I.Play />
      </button>
    </li>
  )
}
