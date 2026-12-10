import { useEffect, useRef } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { plural } from '../lib/format'
import { useBackCloses } from '../lib/router'
import s from './Library.module.css'

// Native <dialog> as an action sheet: focus trapping, Escape and backdrop come for free.
export function TrackActions({ songs, title, onClose }: { songs: Song[]; title: string; onClose: () => void }) {
  const { notify } = useApp()
  const { playNext, enqueue } = usePlayer()
  const ref = useRef<HTMLDialogElement>(null)
  useBackCloses(() => ref.current?.close())
  const what = songs.length === 1 ? `“${title}”` : plural(songs.length, 'track')

  useEffect(() => {
    ref.current?.showModal()
  }, [])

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
        </div>
      </div>
    </dialog>
  )
}
