import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Playlist, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { plural } from '../lib/format'
import { useLibrary } from '../lib/library'
import { useListened } from '../lib/listened'
import s from './Library.module.css'

// Native <dialog> as an action sheet: focus trapping, Escape and backdrop come for free.
export function TrackActions({ songs, title, onClose }: { songs: Song[]; title: string; onClose: () => void }) {
  const { client, notify } = useApp()
  const { playNext, enqueue } = usePlayer()
  const ref = useRef<HTMLDialogElement>(null)
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null)
  const [name, setName] = useState('')
  const ids = songs.map((x) => x.id)
  const what = songs.length === 1 ? `“${title}”` : plural(songs.length, 'track')
  // A whole album's songs: offer the album's listened toggle too. The library index has the
  // album artist; a song only has its own artist.
  const listened = useListened()
  const { albums } = useLibrary()
  const albumId = songs.length > 1 && songs.every((x) => x.albumId === songs[0]!.albumId) ? songs[0]!.albumId : undefined
  const album = albumId && (albums?.find((a) => a.id === albumId) ?? { id: albumId, artist: songs[0]!.artist, name: songs[0]!.album, year: songs[0]!.year })

  useEffect(() => {
    ref.current?.showModal()
    client.getPlaylists().then(setPlaylists, () => setPlaylists([]))
  }, [client])

  function done(message: string) {
    notify(message)
    onClose()
  }

  async function addTo(pl: Playlist) {
    try {
      await client.addToPlaylist(pl.id, ids)
      done(`Added ${what} to ${pl.name}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update playlist', 'error')
    }
  }

  async function create(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    try {
      await client.createPlaylist(name.trim(), ids)
      done(`Created ${name.trim()}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create playlist', 'error')
    }
  }

  return (
    <dialog ref={ref} className={s.sheet} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className={s.sheetBody}>
        <p className="label">{songs.length === 1 ? 'Track' : 'Album'}</p>
        <h2 className={s.sheetTitle}>{title}</h2>
        <div className={s.sheetActions}>
          <button className="btn" onClick={() => (playNext(songs), done(`${what} plays next`))}>
            Play next
          </button>
          <button className="btn" onClick={() => (enqueue(songs), done(`Added ${what} to the queue`))}>
            Add to queue
          </button>
          {album && listened.albums && (
            <button className="btn" aria-pressed={listened.isListened(album.id)} onClick={() => (void listened.toggle(album), onClose())}>
              {listened.isListened(album.id) ? 'Unmark listened' : 'Mark listened'}
            </button>
          )}
        </div>
        <p className="label">Add to playlist</p>
        <ul className={s.sheetList}>
          {playlists === null && <li className={s.faint}>Loading…</li>}
          {playlists?.map((pl) => (
            <li key={pl.id}>
              <button onClick={() => addTo(pl)}>
                <span>{pl.name}</span>
                <span className={s.faint}>{plural(pl.songCount, 'track')}</span>
              </button>
            </li>
          ))}
        </ul>
        <form className={s.inlineForm} onSubmit={create}>
          <input placeholder="New playlist name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New playlist name" />
          <button className="btn" disabled={!name.trim()}>
            Create
          </button>
        </form>
      </div>
    </dialog>
  )
}
