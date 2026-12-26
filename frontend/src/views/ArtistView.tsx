import { useDeferredValue, useMemo, useState } from 'react'
import type { Album, ArtistWithAlbums, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useAsync } from '../lib/useAsync'
import { cx, formatPlays, plainBiography, plural } from '../lib/format'
import { newestFirst, useArtistIndex, useLibrary, type LibraryArtist } from '../lib/library'
import { useAllSongs } from '../lib/songs'
import { countsFor, useAlbumPlays, useTrackPlays } from '../lib/playcounts'
import { usePlayHistory } from '../lib/scrobbles'
import { resolvePlays } from '../lib/home'
import { affinityOf, artistKey } from '../lib/radio'
import { closeArtists, playsPerMonth } from '../lib/artistHistory'
import { href } from '../lib/router'
import { isoDate } from '../lib/stats'
import { shuffled } from '../lib/sort'
import { Cover, GRID_COVER } from '../components/Cover'
import { AlbumGrid } from '../components/AlbumGrid'
import { TrackList } from '../components/TrackList'
import { Missing } from '../components/Status'
import { startRadio } from '../components/Radio'
import { startJourney } from '../components/Journey'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

// What the server said about each artist this session, so Back to an artist draws it at once.
const artists = new Map<string, ArtistWithAlbums>()
const infos = new Map<string, { biography?: string; lastFmUrl?: string }>()

export function ArtistView({ id }: { id: string }) {
  const { client, notify } = useApp()
  const { playSongs, current } = usePlayer()
  // First paint from the cached library; getArtist and getArtistInfo refine it when they answer.
  const { index } = useArtistIndex()
  const cached = index?.get(id)
  const fetched = useAsync(() => client.getArtist(id).then((a) => (artists.set(id, a), a)), [client, id])
  // Separate, so the albums don't wait for Navidrome to ask Last.fm. A failure just hides the text.
  const info = useAsync(() => client.getArtistInfo(id).then((i) => (infos.set(id, i), i)), [client, id])
  const artist = fetched.data ?? artists.get(id)
  const about = info.data ?? infos.get(id)
  const [bioOpen, setBioOpen] = useState(false)
  // Whether the clamp cut the biography; measured while it is clamped (a phone clamps much less text).
  const [bioCut, setBioCut] = useState(false)

  const name = artist?.name ?? cached?.name
  const albums = useMemo(() => (artist ? [...artist.album].sort(newestFirst) : (cached?.albums ?? [])), [artist, cached])
  const library = useLibrary().albums
  const albumPlays = useAlbumPlays(library)
  // A background render behind the store: the plays are counted after the page has drawn.
  const rows = useDeferredValue(usePlayHistory().rows)
  const { songs } = useAllSongs()
  const trackPlays = useTrackPlays()

  // Your history with them: the plays the album counts above add up, so the
  // sparkline agrees with "N plays". Each part hides without data.
  const yours = useMemo(() => {
    if (!rows || !library) return undefined
    const ids = new Set(albums.map((a) => a.id))
    const uts = resolvePlays(rows, countsFor(rows, library).ids).flatMap((p) => (ids.has(p.albumId) ? [p.uts] : []))
    return uts.length ? { first: Math.min(...uts), months: playsPerMonth(uts, Date.now() / 1000) } : undefined
  }, [rows, library, albums])

  if (!name) return <Missing what="artist" error={fetched.error} loading={fetched.loading} onRetry={fetched.reload} />

  const bio = plainBiography(about?.biography)
  const years = albums.flatMap((a) => (a.year ? [a.year] : []))
  const [from, to] = [Math.min(...years), Math.max(...years)]
  const plays = albumPlays && albums.reduce((n, a) => n + albumPlays(a.id), 0)
  const meta = [
    plural(albums.length, 'album'),
    years.length ? (from === to ? from : `${from}–${to}`) : '',
    formatPlays(plays),
    yours && (
      <a href={href('then', isoDate(new Date(yours.first * 1000)))} title="that day">
        {/* Non-breaking hyphens: a phone wrapped the date after "2025-". */}
        first played {isoDate(new Date(yours.first * 1000)).replace(/-/g, '\u2011')}
      </a>
    ),
  ].filter(Boolean)

  async function play(shuffle: boolean) {
    try {
      const songs = (await Promise.all(albums.map((a) => client.getAlbum(a.id)))).flatMap((a) => a.song)
      playSongs(shuffle ? shuffled(songs) : songs)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load albums', 'error')
    }
  }

  // Starts from your most played song of theirs, or the first song of their newest album.
  async function radio() {
    try {
      const first = (songs && trackPlays && mostPlayed(songs, trackPlays, albums, id)[0]) || (await client.getAlbum(albums[0]!.id)).song[0]
      if (first) startRadio({ name: name!, songs: [first], albumIds: albums.map((a) => a.id) })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load albums', 'error')
    }
  }

  return (
    <section>
      <header className={cx(s.hero, s.artistHead)}>
        {/* At the grid size, so it never waits on a large resize. Through getCoverArt: third-party image URLs are blocked by the CSP. */}
        <Cover id={artist?.coverArt ?? `ar-${id}`} size={GRID_COVER} className={cx(s.heroArt, s.artistImage)} alt={name} eager />
        <div className={s.heroText}>
          <p className="label">artist</p>
          <h1 className={s.heroTitle}>{name}</h1>
          <p className={cx('dots', s.heroMeta)}>
            {meta.map((part, i) => (
              <span key={i}>{part}</span>
            ))}
          </p>
          {yours?.months && (
            <p
              className={s.spark}
              role="img"
              aria-label={`plays per month, last two years: peak ${yours.months.peak.plays} in ${yours.months.peak.month}`}
              title={`plays per month, last two years: peak ${yours.months.peak.plays} in ${yours.months.peak.month}`}
            >
              {yours.months.levels.map((l, i) => (
                <span key={i} className={l ? undefined : s.faint} style={{ height: `${(l || 1) * 12.5}%` }} />
              ))}
            </p>
          )}
        </div>
      </header>
      <div className={s.actionRow}>
        <button className="play-button" aria-label={`Play all by ${name}`} title="play all" onClick={() => play(false)} disabled={!albums.length}>
          <I.Play />
        </button>
        <button className="icon-button" aria-label={`Shuffle all by ${name}`} title="shuffle" onClick={() => play(true)} disabled={!albums.length}>
          <I.Shuffle />
        </button>
        <button className="icon-button" aria-label={`Start radio from ${name}`} title="radio" onClick={radio} disabled={!albums.length}>
          <I.Radio />
        </button>
        {/* Only album artists are on it. */}
        {index?.has(id) && (
          <a className="icon-button" href={`${href('map')}?at=${encodeURIComponent(id)}`} aria-label={`${name} on the map`} title="on the map">
            <I.Map />
          </a>
        )}
        {current && artistKey(current.artist) !== artistKey(name) && (
          <button className="icon-button" aria-label={`Journey from ${current.artist} to ${name}`} title={`journey here from ${current.artist}`} onClick={() => startJourney({ artist: name })}>
            <I.Journey />
          </button>
        )}
      </div>
      <MostPlayed id={id} albums={albums} />
      <h2 className={cx('section-title', s.shelfTitle)}>albums</h2>
      <AlbumGrid albums={albums} showArtist={false} />
      {cached && <Close artist={cached} name={name} />}
      {(bio || about?.lastFmUrl) && (
        <section aria-label={`About ${name}`}>
          <h2 className={cx('section-title', s.shelfTitle)}>about</h2>
          <div className={s.artistText}>
            {bio && (
              <p ref={(el) => void (el && !bioOpen && setBioCut(el.scrollHeight > el.clientHeight + 1))} className={cx(s.artistBio, !bioOpen && s.artistBioClamped)}>
                {bio}
              </p>
            )}
            <p className={s.artistLinks}>
              {bioCut && (
                <button className="link-button" aria-expanded={bioOpen} onClick={() => setBioOpen(!bioOpen)}>
                  {bioOpen ? 'less' : 'more'}
                </button>
              )}
              {about?.lastFmUrl && (
                <a href={about.lastFmUrl} target="_blank" rel="noopener noreferrer">
                  {bio ? 'biography from last.fm ↗' : 'last.fm ↗'}
                </a>
              )}
            </p>
          </div>
        </section>
      )}
    </section>
  )
}

/** The artist's songs you play most: on their albums, or credited to them elsewhere (a feature on a compilation). */
function mostPlayed(songs: Song[], playsOf: (s: Song) => number, albums: Album[], id: string) {
  const ids = new Set(albums.map((a) => a.id))
  return songs
    .filter((song) => ids.has(song.albumId) || song.artistId === id)
    .map((song) => ({ song, n: playsOf(song) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 5)
    .map((x) => x.song)
}

// MostPlayed and Close are components of their own so the background render that counts the plays
// can yield between them: each needs a pass over the whole history.
function MostPlayed({ id, albums }: { id: string; albums: Album[] }) {
  const { songs } = useAllSongs()
  const trackPlays = useTrackPlays()
  const top = useMemo(() => (songs && trackPlays ? mostPlayed(songs, trackPlays, albums, id) : []), [songs, trackPlays, albums, id])
  if (!top.length) return null
  return (
    <>
      <h2 className={cx('section-title', s.shelfTitle)}>your most played</h2>
      <TrackList songs={top} stats noArtist />
    </>
  )
}

/** The artists you play in the same sessions, below the albums; drawn in a background render after them. */
function Close({ artist, name }: { artist: LibraryArtist; name: string }) {
  const { index } = useArtistIndex()
  const history = usePlayHistory()
  const shown = useDeferredValue(true, false)
  const rows = useDeferredValue(history.rows)
  // Until the history answers (usually at once, from IndexedDB), no list rather than one that jumps.
  const close = useMemo(
    () => (shown && index && (rows || history.error) ? closeArtists(artist, index.values(), affinityOf(rows ?? [])) : []),
    [shown, artist, index, rows, history.error],
  )
  if (!close.length) return null
  return (
    <>
      <h2 className={cx('section-title', s.shelfTitle)}>close to {name}</h2>
      <ul className={s.closeList}>
        {close.map((a) => (
          <li key={a.id}>
            <a href={href('artist', a.id)}>
              {/* The newest album's cover at the warmed grid size, as on the artist index. Decorative. */}
              <Cover id={a.albums[0]!.coverArt} size={40} className={s.artistThumb} />
              <span className={s.closeName}>{a.name}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  )
}
