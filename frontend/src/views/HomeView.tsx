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
import { greeting, homeRows, lastWeek, resolvePlays, type HomeItem } from '../lib/home'
import { themeFromCover, themeVars } from '../lib/theme'
import { Cover, coverPx, GRID_COVER } from '../components/Cover'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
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
        </div>
      </header>
      {rows?.map((row) => (
        <section key={row.key} className={s.row} aria-labelledby={`home-${row.key}`}>
          <h2 id={`home-${row.key}`} className={lib.sectionLabel}>
            {row.label}
          </h2>
          <ul className={s.strip}>
            {row.items.map((item, i) => (
              <HomeCard key={item.album.id} item={item} eager={i < EAGER} />
            ))}
          </ul>
        </section>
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

function HomeCard({ item: { album, note }, eager }: { item: HomeItem; eager: boolean }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  // The album's own palette, fetched on first hover or focus; CSS shows it while hovered or focused.
  const [vars, setVars] = useState<Record<string, string>>()
  function light() {
    const url = vars || !album.coverArt ? undefined : client.coverArtUrl(album.coverArt, coverPx(GRID_COVER))
    if (url)
      void themeFromCover(url).then(
        (t) => t && setVars(Object.fromEntries(Object.entries(themeVars(t)).map(([k, v]) => [k.replace('--', '--c-'), v]))),
        () => {},
      )
  }
  async function play() {
    try {
      playSongs((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load album', 'error')
    }
  }
  return (
    <li className={cx(lib.card, s.card)} data-lit={vars ? '' : undefined} style={vars} onPointerEnter={light} onFocus={light}>
      <div className={lib.cardArt}>
        <a href={href('album', album.id)} tabIndex={-1} aria-hidden="true">
          <Cover id={album.coverArt} size={GRID_COVER} eager={eager} />
        </a>
        <button className={lib.cardPlay} aria-label={`Play ${album.name}`} onClick={play}>
          <I.Play />
        </button>
      </div>
      <a className={lib.cardTitle} href={href('album', album.id)}>
        {album.name}
      </a>
      <span className={lib.cardSub}>{album.artist}</span>
      {note && <span className={lib.cardStats}>{note}</span>}
    </li>
  )
}
