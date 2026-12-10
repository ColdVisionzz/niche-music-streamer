import { useMemo, useState } from 'react'
import type { ArtistWithAlbums } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useAsync } from '../lib/useAsync'
import { cx, formatPlays, plainBiography, plural } from '../lib/format'
import { newestFirst, useArtistIndex, useLibrary } from '../lib/library'
import { useAllSongs } from '../lib/songs'
import { useAlbumPlays, useTrackPlays } from '../lib/playcounts'
import { shuffled } from '../lib/sort'
import { Cover, GRID_COVER } from '../components/Cover'
import { AlbumGrid } from '../components/AlbumGrid'
import { TrackList } from '../components/TrackList'
import { Status } from '../components/Status'
import { startRadio } from '../components/Radio'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

// What the server said about each artist this session, so Back to an artist draws it at once.
const artists = new Map<string, ArtistWithAlbums>()
const infos = new Map<string, { biography?: string; lastFmUrl?: string }>()

export function ArtistView({ id }: { id: string }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  // First paint from the cached library; getArtist and getArtistInfo refine it when they answer.
  const cached = useArtistIndex().index?.get(id)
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
  const albumPlays = useAlbumPlays(useLibrary().albums)
  const { songs } = useAllSongs()
  const trackPlays = useTrackPlays()
  // The artist's songs: on their albums, or credited to them elsewhere (a feature on a compilation).
  const mostPlayed = useMemo(() => {
    if (!songs || !trackPlays) return []
    const ids = new Set(albums.map((a) => a.id))
    return songs
      .filter((song) => ids.has(song.albumId) || song.artistId === id)
      .map((song) => ({ song, n: trackPlays(song) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 5)
      .map((x) => x.song)
  }, [songs, trackPlays, albums, id])

  if (!name) return <Status error={fetched.error} loading={fetched.loading} onRetry={fetched.reload} />

  const bio = plainBiography(about?.biography)
  const years = albums.flatMap((a) => (a.year ? [a.year] : []))
  const [from, to] = [Math.min(...years), Math.max(...years)]
  const plays = albumPlays && albums.reduce((n, a) => n + albumPlays(a.id), 0)
  const meta = [plural(albums.length, 'album'), years.length ? (from === to ? from : `${from}–${to}`) : '', formatPlays(plays)]
    .filter(Boolean)
    .map((part) => String(part).replace(/ /g, '\u00a0')) // "75 plays" never splits over two lines
    .join(' · ')

  async function play(shuffle: boolean) {
    try {
      const songs = (await Promise.all(albums.map((a) => client.getAlbum(a.id)))).flatMap((a) => a.song)
      playSongs(shuffle ? shuffled(songs) : songs)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load albums', 'error')
    }
  }

  // Starts from your most played song of theirs, or the first song of their newest album.
  async function radio() {
    try {
      const first = mostPlayed[0] ?? (await client.getAlbum(albums[0]!.id)).song[0]
      if (first) startRadio({ name: name!, songs: [first], albumIds: albums.map((a) => a.id) })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load albums', 'error')
    }
  }

  return (
    <section>
      <header className={s.artistHead}>
        {/* At the grid size, so it never waits on a large resize. Through getCoverArt: third-party image URLs are blocked by the CSP. */}
        <Cover id={artist?.coverArt ?? `ar-${id}`} size={GRID_COVER} className={s.artistImage} alt={name} eager />
        <div>
          <p className="label">artist</p>
          <h1 className={s.heroTitle}>{name}</h1>
          <p className={s.heroMeta}>{meta}</p>
        </div>
        <div className={cx(s.heroActions, s.artistActions)}>
          <button className="btn btn-primary" onClick={() => play(false)} disabled={!albums.length}>
            <I.Play /> Play all
          </button>
          <button className="btn" onClick={() => play(true)} disabled={!albums.length}>
            <I.Shuffle /> Shuffle
          </button>
          <button className="btn" onClick={radio} disabled={!albums.length}>
            <I.Radio /> Radio
          </button>
        </div>
      </header>
      {mostPlayed.length > 0 && (
        <>
          <h2 className={s.sectionLabel}>your most played</h2>
          <TrackList songs={mostPlayed} stats />
        </>
      )}
      <h2 className={s.sectionLabel}>albums</h2>
      <AlbumGrid albums={albums} showArtist={false} />
      {(bio || about?.lastFmUrl) && (
        <section aria-label={`About ${name}`}>
          <h2 className={s.sectionLabel}>about</h2>
          <div className={s.artistText}>
            {bio && (
              <p ref={(el) => void (el && !bioOpen && setBioCut(el.scrollHeight > el.clientHeight + 1))} className={cx(s.artistBio, !bioOpen && s.artistBioClamped)}>
                {bio}
              </p>
            )}
            <p className={s.artistLinks}>
              {bioCut && (
                <button className="link-button" aria-expanded={bioOpen} onClick={() => setBioOpen(!bioOpen)}>
                  {bioOpen ? '[-] less' : '[+] more'}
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
