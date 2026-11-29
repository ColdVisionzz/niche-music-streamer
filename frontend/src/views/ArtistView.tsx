import { useState } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useAsync } from '../lib/useAsync'
import { cx, plainBiography, plural } from '../lib/format'
import { Cover } from '../components/Cover'
import { AlbumGrid } from '../components/AlbumGrid'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

export function ArtistView({ id }: { id: string }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  const { data: artist, error, loading, reload } = useAsync(() => client.getArtist(id), [client, id])
  // Separate, so the albums don't wait for Navidrome to ask Last.fm. A failure just hides the text.
  const info = useAsync(() => client.getArtistInfo(id), [client, id])
  const [bioOpen, setBioOpen] = useState(false)
  if (!artist) return <Status error={error} loading={loading} onRetry={reload} />

  const bio = plainBiography(info.data?.biography)

  async function playAll() {
    try {
      const albums = await Promise.all(artist!.album.map((a) => client.getAlbum(a.id)))
      playSongs(albums.flatMap((a) => a.song))
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load albums', 'error')
    }
  }

  return (
    <section>
      <header className={s.pageHead}>
        <div>
          <p className="label">Artist · {plural(artist.album.length, 'album')}</p>
          <h1 className={s.pageTitle}>{artist.name}</h1>
        </div>
        <button className="btn btn-primary" onClick={playAll}>
          <I.Play /> Play all
        </button>
      </header>
      <section className={s.artistAbout} aria-label={`About ${artist.name}`}>
        {/* Through getCoverArt, so Navidrome serves the image itself: third-party image URLs are blocked by the CSP. */}
        <Cover id={artist.coverArt ?? `ar-${artist.id}`} size={320} className={s.artistImage} alt={artist.name} />
        <div className={s.artistText}>
          {bio ? (
            <p className={cx(s.artistBio, !bioOpen && s.artistBioClamped)}>{bio}</p>
          ) : (
            <p className={s.faint}>{info.loading ? 'Loading biography…' : 'No biography yet.'}</p>
          )}
          <p className={s.artistLinks}>
            {bio.length > 600 && (
              <button className="link-button" aria-expanded={bioOpen} onClick={() => setBioOpen(!bioOpen)}>
                {bioOpen ? '[-] less' : '[+] more'}
              </button>
            )}
            {info.data?.lastFmUrl && (
              <a href={info.data.lastFmUrl} target="_blank" rel="noopener noreferrer">
                {bio ? 'biography from last.fm ↗' : 'last.fm ↗'}
              </a>
            )}
          </p>
        </div>
      </section>
      <AlbumGrid albums={[...artist.album].sort((a, b) => (b.year ?? 0) - (a.year ?? 0))} showArtist={false} />
    </section>
  )
}
