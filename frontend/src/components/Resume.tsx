import { usePlayer } from '../player/PlayerContext'
import { resume, useSavedQueue } from '../player/persist'
import { formatTime } from '../lib/format'
import { Cover } from './Cover'
import * as I from './Icons'
import s from './Resume.module.css'

/** A `▶ resume <title> · 2:31` pill from the last session's queue, on home and Now Playing; nothing once something plays. */
export function Resume() {
  const player = usePlayer()
  const saved = useSavedQueue()
  const song = saved?.songs[saved.index]
  if (!saved || !song) return null
  return (
    <p className={s.resume}>
      <Cover id={song.coverArt} albumId={song.albumId} size={40} className={s.art} />
      <button className="btn" onClick={() => resume(player, saved)}>
        <I.Play /> resume <span className={s.title}>{song.title}</span> · {formatTime(saved.position)}
      </button>
      <span className={s.artist}>{song.artist}</span>
    </p>
  )
}
