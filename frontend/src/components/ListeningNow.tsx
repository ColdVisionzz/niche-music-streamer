import { href } from '../lib/router'
import { useNowPlaying } from '../lib/nowPlaying'
import { Cover } from './Cover'
import lib from './Library.module.css'
import s from './ListeningNow.module.css'

// The sidebar is narrow; more than this and the account links get pushed down.
const SIDEBAR_MAX = 4

/**
 * What the other users are playing now: a section on home, a compact list in the
 * desktop sidebar. Nothing at all while nobody else is listening.
 */
export function ListeningNow({ variant }: { variant: 'home' | 'sidebar' }) {
  const others = useNowPlaying()
  if (!others.length) return null

  if (variant === 'sidebar')
    return (
      <div className={s.side}>
        <h2 className="label">listening</h2>
        <ul className={s.sideList}>
          {others.slice(0, SIDEBAR_MAX).map((e) => (
            <li key={e.username}>
              <a className={s.sideLine} href={href('album', e.albumId)} title={`${e.username}: ${e.title} · ${e.artist}`}>
                <span className={s.user}>{e.username}</span> <Pulse /> {e.title}
              </a>
            </li>
          ))}
        </ul>
      </div>
    )

  return (
    <div className={s.home}>
      <h2 id="home-listening" className={lib.sectionLabel}>
        listening now
      </h2>
      <ul className={s.list} aria-labelledby="home-listening">
        {others.map((e) => (
          <li key={e.username} className={s.line}>
            <a href={href('album', e.albumId)} tabIndex={-1} aria-hidden="true">
              <Cover id={e.coverArt} albumId={e.albumId} size={40} className={s.art} />
            </a>
            <span className={s.what}>
              <span className={s.user}>{e.username}</span> <Pulse />{' '}
              <a className={s.title} href={href('album', e.albumId)}>
                {e.title}
              </a>
              <span className={s.sep}> · </span>
              {e.artistId ? <a href={href('artist', e.artistId)}>{e.artist}</a> : e.artist}
            </span>
            <span className={s.ago}>{e.minutesAgo > 0 ? `${e.minutesAgo} min ago` : 'now'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const Pulse = () => (
  <span className={s.pulse} aria-hidden="true">
    ▶
  </span>
)
