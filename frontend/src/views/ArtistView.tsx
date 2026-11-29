import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useAsync } from '../lib/useAsync'
import { plural } from '../lib/format'
import { AlbumGrid } from '../components/AlbumGrid'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

export function ArtistView({ id }: { id: string }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  const { data: artist, error, loading, reload } = useAsync(() => client.getArtist(id), [client, id])
  if (!artist) return <Status error={error} loading={loading} onRetry={reload} />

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
      <AlbumGrid albums={[...artist.album].sort((a, b) => (b.year ?? 0) - (a.year ?? 0))} showArtist={false} />
    </section>
  )
}
