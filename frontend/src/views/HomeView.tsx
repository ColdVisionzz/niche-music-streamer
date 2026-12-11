import { Fragment, useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useApp } from '../AppContext'
import type { NicheClient, Wish } from '../api/niche'
import type { Album } from '../api/subsonic'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx, formatListenedShort, plural } from '../lib/format'
import { useLibrary } from '../lib/library'
import { usePlayHistory } from '../lib/scrobbles'
import type { Scrobble } from '../lib/stats'
import { countsFor } from '../lib/playcounts'
import { ratingsStore } from '../lib/ratings'
import { picksStore } from '../lib/picks'
import { useIsAdmin } from '../lib/admin'
import { useHearts } from '../lib/hearts'
import { shuffled } from '../lib/sort'
import { greeting, homeRows, lastWeek, resolvePlays, unheard, wishNews, type AlbumPlay } from '../lib/home'
import { matchLibrary } from '../lib/matchLibrary'
import { useNowPlaying } from '../lib/nowPlaying'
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
import { Resume } from '../components/Resume'
import lib from '../components/Library.module.css'
import s from './Home.module.css'

// The first covers of each row load at once; the rest when scrolled near (Cover).
const EAGER = 6

// Phones: "jump back in" right under the greeting, news and friends folded into a line after it.
const PHONE = '(max-width: 600px)'
const subscribePhone = (cb: () => void) => {
  const m = matchMedia(PHONE)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const usePhone = () => useSyncExternalStore(subscribePhone, () => matchMedia(PHONE).matches)

/** The first screen: a greeting, then rows of albums to put on next. */
export function HomeView() {
  const { client } = useApp()
  const library = useLibrary()
  const phone = usePhone()
  const history = usePlayHistory()
  // Once drawn, a background render behind the store: a new play re-counts the history after the
  // page has drawn it. The first plays are used at once, so the rows come with the greeting.
  const log = useDeferredValue(history.rows) ?? history.rows
  // Ratings are the owner's (ratings.ts): rediscover counts them for the owner only, so other
  // listeners aren't shown albums they never heard.
  const isAdmin = useIsAdmin()
  const ratings = ratingsStore.use()
  const picks = picksStore.use()
  const [now] = useState(() => Date.now() / 1000)
  // Until the history answers (from IndexedDB, usually at once), draw nothing rather than rows that jump.
  const ready = !!library.albums && !!(log || history.error)
  // the first render draws the greeting and "jump back in"; the rows under it follow in a
  // background render (React yields between them), so a large history doesn't hold up the page.
  const later = useDeferredValue(ready, false)
  const { week, plays } = useMemo(() => {
    if (!ready) return {}
    const albums = library.albums!
    const plays = log ? resolvePlays(log, countsFor(log, albums).ids) : []
    return { plays, week: lastWeek(plays, new Map(albums.map((a) => [a.id, a])), now) }
  }, [ready, log, library.albums, now])
  const rows = useMemo(
    () => plays && homeRows(plays, library.albums!, (isAdmin && ratings.albums) || {}, picks.albums ?? {}, now, later ? Infinity : 1),
    [plays, library.albums, isAdmin, ratings.albums, picks.albums, now, later],
  )

  const day = dayNumber(new Date(now * 1000))
  // After "jump back in", or first when that row is empty; drawn in the background render with the rest.
  const mixesAt = rows?.[0]?.key === 'recent' ? 0 : -1
  const after = later && plays && <Unheard rows={log} plays={plays} now={now} day={day} />
  // On phones after "jump back in" when there is one.
  const socialAt = phone && mixesAt === 0 ? 0 : -1
  const social = <Social now={now} fold={phone} />

  const wrapYear = useMemo(() => log && offeredYear(log, new Date(now * 1000)), [log, now])
  const summary = week?.plays ? `${formatListenedShort(week.seconds) || plural(week.plays, 'play')} in the last 7 days · ${plural(week.albums, 'album')}` : ''

  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={cx(lib.pageTitle, s.greeting, 'cursor')}>
            {greeting(new Date(now * 1000).getHours())}, {client.credentials.username}
          </h1>
          <Resume />
          {summary && <p className={s.summary}>{summary}</p>}
          {wrapYear && <a className={s.wrapped} href={href('wrapped', String(wrapYear))}>{`> your ${wrapYear}, wrapped ▸`}</a>}
          <Liked />
          <Tip />
        </div>
      </header>
      {socialAt < 0 && social}
      {mixesAt < 0 && after}
      {rows?.slice(0, later ? undefined : mixesAt + 1).map((row, i) => (
        <Fragment key={row.key}>
          <AlbumStrip id={`home-${row.key}`} label={row.label} items={row.items} eager={EAGER} />
          {i === socialAt && social}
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

/** Home's mixes. Its own component, so the background render can yield before and after it. */
function Mixes({ rows, unheard, now, day }: { rows?: Scrobble[]; unheard: Album[]; now: number; day: number }) {
  const { albums } = useLibrary()
  const mixRow = useMemo(() => {
    if (!rows || !albums) return []
    const have = new Set(albums.map((a) => artistKey(a.artist)))
    return mixes(rows, affinityOf(rows), (k) => have.has(k), now, day)
  }, [rows, albums, now, day])
  return (mixRow.length > 0 || unheard.length > 0) && <MixStrip mixes={mixRow} unheard={unheard} day={day} />
}

/** unplayed albums near what you play, worked out once for the mixes' discovery card and the row after them. */
function Unheard({ rows, plays, now, day }: { rows?: Scrobble[]; plays: AlbumPlay[]; now: number; day: number }) {
  const { albums } = useLibrary()
  const items = useMemo(() => (rows && albums ? unheard(plays, albums, affinityOf(rows), now, day) : []), [plays, rows, albums, now, day])
  const fresh = useMemo(() => items.map((i) => i.album), [items])
  return (
    <>
      <Mixes rows={rows} unheard={fresh} now={now} day={day} />
      {items.length > 0 && <AlbumStrip id="home-unheard" label="you haven't heard" items={items} />}
    </>
  )
}

/** Hearted songs aren't albums, so not a row: one line under the greeting, while there are any. */
function Liked() {
  const { playSongs } = usePlayer()
  const songs = Object.values(useHearts().songs ?? {})
  if (!songs.length) return null
  return (
    <p className={s.liked}>
      <a href={href('songs') + '?liked=1'}>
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

/** Request news and who else is listening; on phones one line that opens to show them. */
function Social({ now, fold }: { now: number; fold: boolean }) {
  const requests = useRequestNews(now)
  const others = useNowPlaying()
  const body = (
    <>
      <RequestNews {...requests} />
      <ListeningNow variant="home" />
    </>
  )
  if (!fold) return body
  const n = requests.news.length
  const line = [n && `${plural(n, 'request')} in`, others.length && `${others.length} listening now`].filter(Boolean).join(' · ')
  return (
    line && (
      <details className={s.fold}>
        <summary>{line}</summary>
        {body}
      </details>
    )
  )
}

/** Your requests an admin marked added since the last ×, each linking to the album when the library has it. */
function useRequestNews(now: number) {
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
  return { news, albumOf, dismiss }
}

function RequestNews({ news, albumOf, dismiss }: ReturnType<typeof useRequestNews>) {
  if (!news.length) return null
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
