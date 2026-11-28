import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useAsync } from '../lib/useAsync'
import { formatDuration, plural } from '../lib/format'
import { Cover } from '../components/Cover'
import { TrackList } from '../components/TrackList'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

export function PlaylistView({ id }: { id: string }) {
  const { client } = useApp()
  const { playList } = usePlayer()
  const { data: pl, error, loading, reload } = useAsync(() => client.getPlaylist(id), [client, id])
  if (!pl) return <Status error={error} loading={loading} onRetry={reload} />
  return (
    <article>
      <header className={s.hero}>
        <Cover id={pl.coverArt} size={320} className={s.heroArt} />
        <div className={s.heroText}>
          <p className="label">Playlist{pl.owner ? ` · ${pl.owner}` : ''}</p>
          <h1 className={s.heroTitle}>{pl.name}</h1>
          <p className={s.heroMeta}>
            {plural(pl.songCount, 'track')} · {formatDuration(pl.duration)}
          </p>
          <div className={s.heroActions}>
            <button className="btn btn-primary" disabled={!pl.entry.length} onClick={() => playList(pl.entry)}>
              <I.Play /> Play
            </button>
          </div>
        </div>
      </header>
      <Status empty={pl.entry.length ? undefined : 'This playlist is empty. Add tracks with “…” on any song.'} />
      <TrackList songs={pl.entry} />
    </article>
  )
}
