import type { NowPlayingEntry, Song } from '../api/subsonic'
import { href } from '../lib/router'
import { rowOf, useMenu } from '../lib/useMenu'
import { useNowPlaying } from '../lib/nowPlaying'
import { Credit } from './Credit'
import { Cover } from './Cover'
import { startRadio } from './Radio'
import { joinRoom, useRooms, useTogether } from './Together'
import * as I from './Icons'
import s from './ListeningNow.module.css'

// The sidebar is narrow; more than this and the account links get pushed down.
const SIDEBAR_MAX = 4

/**
 * What the other users are playing now: a section on home, a compact list in the
 * desktop sidebar. Nothing at all while nobody else is listening.
 */
export function ListeningNow({ variant }: { variant: 'home' | 'sidebar' }) {
  const others = useNowPlaying()
  const menu = useMenu((el) => {
    const e = others[rowOf(el)]
    return e && { song: songOf(e) }
  })
  if (!others.length) return null

  if (variant === 'sidebar')
    return (
      <div className={s.side}>
        <h2 className="label">listening now</h2>
        <ul className={s.sideList} {...menu}>
          {others.slice(0, SIDEBAR_MAX).map((e, i) => (
            <li key={e.username} data-i={i} className={s.sideItem}>
              <a className={s.sideLine} href={href('album', e.albumId)} title={`${e.username}: ${e.title} · ${e.artist}`}>
                <span className={s.sideWho}>
                  <Pulse /> <span className={s.user}>{e.username}</span>
                </span>
                <span className={s.sideTitle}>{e.title}</span>
              </a>
              <Along entry={e} />
            </li>
          ))}
        </ul>
      </div>
    )

  return (
    <div className={s.home}>
      <h2 id="home-listening" className="section-title">
        listening now
      </h2>
      <ul className={s.list} aria-labelledby="home-listening" {...menu}>
        {others.map((e, i) => (
          <li key={e.username} data-i={i} className={s.line}>
            <a href={href('album', e.albumId)} tabIndex={-1} aria-hidden="true">
              <Cover id={e.coverArt} albumId={e.albumId} size={40} className={s.art} />
            </a>
            <span className={s.what}>
              <span className={s.user}>{e.username}</span> <Pulse />{' '}
              <a className={s.title} href={href('album', e.albumId)}>
                {e.title}
              </a>
              <span className={s.sep}> · </span>
              <Credit of={e} />
            </span>
            <span className={s.ago}>{e.minutesAgo > 0 ? `${e.minutesAgo} min ago` : 'now'}</span>
            <Along entry={e} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The rest is the Song; the player fields would only ride along in the saved queue. */
function songOf({ username, minutesAgo, playerId, playerName, ...song }: NowPlayingEntry): Song {
  return song
}

/** A small live light beside a name. */
const Pulse = () => <span className={s.pulse} aria-hidden="true" />

/** Join their room when it is open; else listen along: their track now, and a radio from it after. */
function Along({ entry }: { entry: NowPlayingEntry }) {
  const room = useRooms().find((r) => r.host === entry.username.toLowerCase())
  const now = useTogether()
  if (room) {
    const inside = now?.role === 'guest' && now.host === room.host
    return (
      <button className={`icon-button ${s.join}`} disabled={inside} aria-label={inside ? `Listening with ${entry.username}` : `Join ${entry.username}’s room`} title={inside ? 'you are in this room' : 'listen together'} onClick={() => joinRoom(room.host)}>
        <I.Together />
      </button>
    )
  }
  const { username } = entry
  const song = songOf(entry)
  return (
    <button className="icon-button" aria-label={`Listen along with ${username}`} title="listen along" onClick={() => startRadio({ name: `${username}'s ${song.title}`, songs: [song] })}>
      <I.Play />
    </button>
  )
}
