import { useState, type FormEvent } from 'react'
import { useApp } from '../AppContext'
import { useAsync } from '../lib/useAsync'
import { href } from '../lib/router'
import { formatDuration, plural } from '../lib/format'
import { Cover } from '../components/Cover'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

export function PlaylistsView() {
  const { client, notify } = useApp()
  const { data, error, loading, reload } = useAsync(() => client.getPlaylists(), [client])
  const [name, setName] = useState('')

  async function create(e: FormEvent) {
    e.preventDefault()
    try {
      await client.createPlaylist(name.trim())
      setName('')
      reload()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create playlist', 'error')
    }
  }

  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>playlists</h1>
        <form className={s.inlineForm} onSubmit={create}>
          <input placeholder="New playlist" value={name} onChange={(e) => setName(e.target.value)} aria-label="New playlist name" />
          <button className="btn" disabled={!name.trim()}>
            Create
          </button>
        </form>
      </header>
      <Status error={error} loading={loading && !data} onRetry={reload} empty={data && !data.length ? 'No playlists yet. Create one here, or use “…” on any track.' : undefined} />
      <ul className={s.rows}>
        {data?.map((pl) => (
          <li key={pl.id}>
            <a href={href('playlist', pl.id)} className={s.row}>
              <Cover id={pl.coverArt} size={64} className={s.rowArt} />
              <span className={s.rowName}>{pl.name}</span>
              <span className={s.faint}>
                {plural(pl.songCount, 'track')} · {formatDuration(pl.duration)}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
