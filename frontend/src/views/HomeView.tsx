import { Fragment, useEffect, useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import type { NicheClient, Wish } from '../api/niche'
import type { Album } from '../api/subsonic'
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
import { greeting, homeRows, lastWeek, resolvePlays, unheard, wishNews } from '../lib/home'
import { matchLibrary } from '../lib/matchLibrary'
import { offeredYear } from '../lib/wrapped'
import { affinityOf, artistKey } from '../lib/radio'
import { dayNumber, mixes } from '../lib/mixes'
import { MixStrip } from '../components/MixCard'
import { AlbumStrip } from '../components/AlbumStrip'
import { Cover } from '../components/Cover'
import * as I from '../components/Icons'
import { Status } from '../components/Status'
import { ListeningNow } from '../components/ListeningNow'
import { Tip } from '../components/Tip'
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
  const { rows, week, plays } = useMemo(() => {
    if (!ready) return {}
    const plays = history.rows ? resolvePlays(history.rows, countsFor(history.rows, library.albums!).ids) : []
    const albums = library.albums!
    return { plays, rows: homeRows(plays, albums, (isAdmin && ratings.albums) || {}, picks.albums ?? {}, now), week: lastWeek(plays, new Map(albums.map((a) => [a.id, a])), now) }
  }, [ready, history.rows, library.albums, isAdmin, ratings.albums, picks.albums, now])

  const day = dayNumber(new Date(now * 1000))
  const mixRow = useMemo(() => {
    if (!history.rows || !library.albums) return []
    const have = new Set(library.albums.map((a) => artistKey(a.artist)))
    return mixes(history.rows, affinityOf(history.rows), (k) => have.has(k), now, day)
  }, [history.rows, library.albums, now, day])
  // After "jump back in", or first when that row is empty.
  const mixesAt = rows?.[0]?.key === 'recent' ? 0 : -1
  const mixStrip = mixRow.length > 0 && <MixStrip mixes={mixRow} day={day} />
  // unplayed albums near what you play, after the mixes.
  const unheardRow = useMemo(() => (plays && history.rows ? unheard(plays, library.albums!, affinityOf(history.rows), now, day) : []), [plays, history.rows, library.albums, now, day])
  const after = (
    <>
      {mixStrip}
      {unheardRow.length > 0 && <AlbumStrip id="home-unheard" label="you haven't heard" items={unheardRow} />}
    </>
  )

  const wrapYear = useMemo(() => history.rows && offeredYear(history.rows, new Date(now * 1000)), [history.rows, now])
  const summary = week?.plays ? `${formatListenedShort(week.seconds) || plural(week.plays, 'play')} in the last 7 days · ${plural(week.albums, 'album')}` : ''

  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={cx(lib.pageTitle, s.greeting, 'cursor')}>
            {greeting(new Date(now * 1000).getHours())}, {client.credentials.username}
          </h1>
          {summary && <p className={s.summary}>{summary}</p>}
          {wrapYear && <a className={s.wrapped} href={href('wrapped', String(wrapYear))}>{`> your ${wrapYear}, wrapped ▸`}</a>}
          <Liked />
          <Tip />
        </div>
      </header>
      <RequestNews now={now} />
      <ListeningNow variant="home" />
      {mixesAt < 0 && after}
      {rows?.map((row, i) => (
        <Fragment key={row.key}>
          <AlbumStrip id={`home-${row.key}`} label={row.label} items={row.items} eager={EAGER} />
          {i === mixesAt && after}
        </Fragment>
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

// One wishlist fetch per sign-in: home only looks for news, the wishlist page loads its own.
let wishCache: { niche: NicheClient; wishes: Promise<Wish[]> } | undefined
function loadWishes(niche: NicheClient) {
  if (wishCache?.niche !== niche) {
    const wishes = niche.wishlist().then((r) => r.wishes)
    wishCache = { niche, wishes }
    wishes.catch(() => wishCache?.wishes === wishes && (wishCache = undefined)) // the next visit tries again
  }
  return wishCache.wishes
}

const SEEN = 'niche.wishSeen.'
function savedSeen(user: string) {
  try {
    const v = localStorage.getItem(SEEN + user)
    return v ? Number(v) : null
  } catch {
    return null
  }
}

/** Your requests an admin marked added since the last ×, each linking to the album when the library has it. */
function RequestNews({ now }: { now: number }) {
  const { client, niche } = useApp()
  const library = useLibrary()
  const user = client.credentials.username
  const [wishes, setWishes] = useState<Wish[]>()
  const [seen, setSeen] = useState(() => savedSeen(user))
  useEffect(() => {
    let live = true
    loadWishes(niche).then((w) => live && setWishes(w), () => {})
    return () => void (live = false)
  }, [niche])
  const news = useMemo(() => (wishes ? wishNews(wishes, user, seen, now) : []), [wishes, user, seen, now])
  const albumOf = useMemo(() => {
    if (!news.length || !library.albums) return new Map<string, Album>()
    const { pairs } = matchLibrary(news.map((w) => ({ artist: w.artist, title: w.name, id: w.id })), library.albums)
    return new Map(pairs.map(([album, w]) => [w.id, album]))
  }, [news, library.albums])
  if (!news.length) return null

  // The latest resolve shown, not this device's clock: one marked a minute later still shows.
  function dismiss() {
    const at = Math.max(...news.map((w) => Date.parse(w.resolved!.at)))
    setSeen(at)
    try {
      localStorage.setItem(SEEN + user, String(at))
    } catch {
      /* storage blocked: hidden for this visit */
    }
  }
  return (
    <section className={s.news} aria-labelledby="home-news">
      <div className={s.newsHead}>
        <h2 id="home-news" className={lib.sectionLabel}>
          your request is in
        </h2>
        <button className="icon-button" aria-label="Dismiss request news" title="dismiss" onClick={dismiss}>
          <I.Close />
        </button>
      </div>
      <ul className={s.newsList}>
        {news.map((w) => {
          const album = albumOf.get(w.id)
          const to = album ? href('album', album.id) : href('wishlist')
          return (
            <li key={w.id} className={s.newsLine}>
              <a href={to} tabIndex={-1} aria-hidden="true">
                <Cover id={album?.coverArt} albumId={album?.id} size={40} className={s.newsArt} />
              </a>
              <a className={s.newsWhat} href={to}>
                <span className={s.newsArtist}>{w.artist}</span> — {w.name}
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
