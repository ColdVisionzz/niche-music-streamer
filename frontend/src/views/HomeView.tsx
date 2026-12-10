import { useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx, formatListenedShort, plural } from '../lib/format'
import { useLibrary } from '../lib/library'
import { usePlayHistory } from '../lib/scrobbles'
import { countsFor } from '../lib/playcounts'
import { ratingsStore } from '../lib/ratings'
import { picksStore } from '../lib/picks'
import { useIsAdmin } from '../lib/admin'
import { useHearts } from '../lib/hearts'
import { shuffled } from '../lib/sort'
import { LIKED } from './SongsView'
import { greeting, homeRows, lastWeek, resolvePlays } from '../lib/home'
import { AlbumStrip } from '../components/AlbumStrip'
import * as I from '../components/Icons'
import { Status } from '../components/Status'
import { ListeningNow } from '../components/ListeningNow'
import lib from '../components/Library.module.css'
import s from './Home.module.css'

// The first covers of each row load at once; the rest when scrolled near (Cover).
const EAGER = 6

/** The first screen: a greeting, then rows of albums to put on next. */
export function HomeView() {
  const { client } = useApp()
  const library = useLibrary()
  const history = usePlayHistory()
  // Ratings are the owner's (ratings.ts): rediscover counts them for the owner only, so other
  // listeners aren't shown albums they never heard.
  const isAdmin = useIsAdmin()
  const ratings = ratingsStore.use()
  const picks = picksStore.use()
  const [now] = useState(() => Date.now() / 1000)
  // Until the history answers (from IndexedDB, usually at once), draw nothing rather than rows that jump.
  const ready = library.albums && (history.rows || history.error)
  const { rows, week } = useMemo(() => {
    if (!ready) return {}
    const plays = history.rows ? resolvePlays(history.rows, countsFor(history.rows, library.albums!).ids) : []
    const albums = library.albums!
    return { rows: homeRows(plays, albums, (isAdmin && ratings.albums) || {}, picks.albums ?? {}, now), week: lastWeek(plays, new Map(albums.map((a) => [a.id, a])), now) }
  }, [ready, history.rows, library.albums, isAdmin, ratings.albums, picks.albums, now])

  const summary = week?.plays ? `${formatListenedShort(week.seconds) || plural(week.plays, 'play')} in the last 7 days · ${plural(week.albums, 'album')}` : ''

  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={cx(lib.pageTitle, s.greeting, 'cursor')}>
            {greeting(new Date(now * 1000).getHours())}, {client.credentials.username}
          </h1>
          {summary && <p className={s.summary}>{summary}</p>}
          <Liked />
        </div>
      </header>
      <ListeningNow variant="home" />
      {rows?.map((row) => (
        <AlbumStrip key={row.key} id={`home-${row.key}`} label={row.label} items={row.items} eager={EAGER} />
      ))}
      {rows && !rows.length && (
        <div className={lib.status}>
          <p>nothing played yet.</p>
          <a className="btn" href={href('albums')}>
            browse albums
          </a>
        </div>
      )}
      <Status error={ready ? undefined : library.error} onRetry={library.retry} loading={!ready && !library.error} />
    </section>
  )
}

/** Hearted songs aren't albums, so not a row: one line under the greeting, while there are any. */
function Liked() {
  const { playSongs } = usePlayer()
  const songs = Object.values(useHearts().songs ?? {})
  if (!songs.length) return null
  return (
    <p className={s.liked}>
      <a href={href('songs')} onClick={() => localStorage.setItem(LIKED, '1')}>
        <span className={s.likedHeart}>♥</span> liked songs
      </a>
      <span className={s.likedCount}>· {songs.length} ·</span>
      <button className="btn" onClick={() => playSongs(shuffled(songs))}>
        <I.Shuffle /> shuffle
      </button>
    </p>
  )
}
