import { useEffect, useRef } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { plural } from '../lib/format'
import { href, useBackCloses } from '../lib/router'
import { startRadio } from './Radio'
import { useHearts } from '../lib/hearts'
import s from './Library.module.css'

// Native <dialog> as an action sheet: focus trapping, Escape and backdrop come for free.
export function TrackActions({ songs, title, onClose }: { songs: Song[]; title: string; onClose: () => void }) {
  const { notify } = useApp()
  const { playNext, enqueue } = usePlayer()
  const hearts = useHearts()
  const ref = useRef<HTMLDialogElement>(null)
  const leave = useBackCloses(() => ref.current?.close())
  const what = songs.length === 1 ? `“${title}”` : plural(songs.length, 'track')

  useEffect(() => {
    ref.current?.showModal()
  }, [])

  const song = songs.length === 1 ? songs[0] : undefined
  // A link in the sheet replaces its history entry, so Back returns to this page.
  const go = (path: string) => (e: { preventDefault(): void }) => {
    e.preventDefault()
    leave(path)
    onClose()
  }

  function done(message: string) {
    notify(message)
    onClose()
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
          {song && (
            <>
              <button className="btn" onClick={() => (void hearts.toggle(song), onClose())}>{hearts.isHearted(song.id) ? '♥ Unlike' : '♡ Like'}</button>
              <button className="btn" onClick={() => (startRadio({ name: song.title, songs: [song] }), onClose())}>
                Start radio
              </button>
              <a className="btn" href={href('album', song.albumId)} onClick={go(`/album/${song.albumId}`)}>
                Go to album
              </a>
              {song.artistId && (
                <a className="btn" href={href('artist', song.artistId)} onClick={go(`/artist/${song.artistId}`)}>
                  Go to artist
                </a>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
