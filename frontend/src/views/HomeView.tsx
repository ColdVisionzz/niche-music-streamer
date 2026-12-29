import { Fragment, useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useApp } from '../AppContext'
import type { Album, Client, Song } from '../api/subsonic'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { rowOf, useMenu } from '../lib/useMenu'
import { cx, formatListenedShort, formatTime, plural } from '../lib/format'
import { useLibrary } from '../lib/library'
import { usePlayHistory } from '../lib/scrobbles'
import type { Scrobble } from '../lib/stats'
import type { Taste } from '../lib/taste'
import { countsFor } from '../lib/playcounts'
import { ratingsStore } from '../lib/ratings'
import { useIsAdmin } from '../lib/admin'
import { useHearts } from '../lib/hearts'
import { canKeep, useKeptSongs } from '../lib/offline'
import { useWishes } from '../lib/wishes'
import { shuffled } from '../lib/sort'
import { greeting, homeRows, lastWeek, resolvePlays, started, unfinished, unheard, wishNews, type AlbumPlay, type HomeItem } from '../lib/home'
import { matchLibrary } from '../lib/matchLibrary'
import { useOffer } from '../lib/handoff'
import { useNowPlaying } from '../lib/nowPlaying'
import { offeredYear } from '../lib/wrapped'
import { useTaste } from '../lib/useTaste'
import { dayNumber, mixes } from '../lib/mixes'
import { MixStrip } from '../components/MixCard'
import { Stations } from '../components/Stations'
import { AlbumStrip } from '../components/AlbumStrip'
import { Cover } from '../components/Cover'
import * as I from '../components/Icons'
import { Status } from '../components/Status'
import { ListeningNow } from '../components/ListeningNow'
import { BlendAsks } from '../components/Blend'
import { lookForHandoff, pickUp } from '../components/Handoff'
import { ForLater } from '../components/Later'
import { NotedLately } from '../components/Notes'
import { Hub } from '../components/Hub'
import { Sent } from '../components/Send'
import { StaffPicks } from '../components/StaffPicks'
import { Starter } from '../components/Starter'
import { Tip } from '../components/Tip'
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

/** What is in a row whose name leaves it open. */
const HOW: Record<string, ReactNode> = {
  unfinished: 'albums with songs left to hear',
  rediscover: 'loved, but not lately',
  day: (
    <a className={s.more} href={href('then')}>
      go further back
    </a>
  ),
}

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
  const left = useUnfinished(later ? plays : undefined, library.albums, now)
  const rows = useMemo(
    () => plays && homeRows(plays, library.albums!, (isAdmin && ratings.albums) || {}, now, left, later ? Infinity : 1),
    [plays, library.albums, isAdmin, ratings.albums, now, left, later],
  )

  const day = dayNumber(new Date(now * 1000))
  // After "jump back in", or first when that row is empty; drawn in the background render with the rest.
  const mixesAt = rows?.[0]?.key === 'recent' ? 0 : -1
  const after = later && plays && <Unheard rows={log} plays={plays} now={now} day={day} />
  // After "jump back in" when there is one: on phones folded into a line before the mixes, on
  // wider screens, open, after them.
  const socialAt = mixesAt
  const social = <Social now={now} fold={phone} />
  // For new listeners: under the shortcuts, or on phones after the fold, so resume stays next to "jump back in".
  const tip = <Tip />

  const wrapYear = useMemo(() => log && offeredYear(log, new Date(now * 1000)), [log, now])
  // The latest albums lead the shortcuts on wide screens; at least the first three always show
  // (beside resume, liked and wrapped at most), so "jump back in" starts after them unless that
  // leaves it under four. Phones show one at most there: "jump back in" keeps them all.
  const recent = rows?.[0]?.key === 'recent' ? rows[0].items : []
  const jumpBack = !phone && recent.length >= 3 + 4 ? recent.slice(3) : recent
  const summary = week?.plays ? `${formatListenedShort(week.seconds) || plural(week.plays, 'play')} in the last 7 days · ${plural(week.albums, 'album')}` : ''

  return (
    <section>
      <header className={s.head}>
        <h1 className={s.greeting}>
          {greeting(new Date(now * 1000).getHours())}, {client.credentials.username}
        </h1>
        {summary && (
          <a className={s.summary} href={href('stats')}>
            {summary}
          </a>
        )}
      </header>
      <Shortcuts recent={recent} wrapYear={wrapYear} phone={phone} />
      {ready && log && !log.length && <Starter day={day} />}
      <BlendAsks />
      <Sent />
      {!phone && tip}
      {socialAt < 0 && plays && <StaffPicks plays={plays} now={now} />}
      {socialAt < 0 && (ready || library.error) && <Hub />}
      {socialAt < 0 && social}
      {phone && socialAt < 0 && tip}
      {mixesAt < 0 && later && <ForLater plays={plays} />}
      {mixesAt < 0 && after}
      {mixesAt < 0 && <NotedLately />}
      {rows?.slice(0, later ? undefined : mixesAt + 1).map((row, i) => (
        <Fragment key={row.key}>
          <AlbumStrip id={`home-${row.key}`} label={row.label} how={HOW[row.key]} items={row.key === 'recent' ? jumpBack : row.items} eager={EAGER} />
          {i === socialAt && plays && <StaffPicks plays={plays} now={now} />}
          {i === socialAt && <Hub />}
          {i === socialAt && phone && social}
          {i === socialAt && phone && tip}
          {i === mixesAt && later && <ForLater plays={plays} />}
          {i === mixesAt && after}
          {i === mixesAt && <NotedLately />}
          {i === socialAt && !phone && social}
        </Fragment>
      ))}
      <Status error={ready ? undefined : library.error} onRetry={library.retry} loading={!ready && !library.error} />
    </section>
  )
}

// Track lists of started albums, kept for the session, or the request for one: true once it is in.
const trackLists = new WeakMap<Client, Map<string, Song[] | Promise<boolean>>>()

/**
 * The "unfinished" row. It draws at once from the track counts; the track lists of the albums it
 * shows load behind it, and an album with nothing left but skits gives its place to the next.
 */
function useUnfinished(plays: AlbumPlay[] | undefined, albums: Album[] | undefined, now: number): HomeItem[] {
  const { client } = useApp()
  const [loaded, setLoaded] = useState(0)
  let lists = trackLists.get(client)
  if (!lists) trackLists.set(client, (lists = new Map()))
  const known = lists
  const from = useMemo(() => (plays && albums ? started(plays, new Map(albums.map((a) => [a.id, a])), now) : []), [plays, albums, now])
  const items = useMemo(
    () =>
      unfinished(from, (id) => {
        const songs = known.get(id)
        return songs instanceof Promise ? undefined : songs
      }),
    [from, known, loaded],
  )
  useEffect(() => {
    const waits = items.flatMap(({ album: { id } }) => {
      const had = known.get(id)
      if (had) return had instanceof Promise ? had : []
      const wait = client.getAlbum(id).then(
        (a) => !!known.set(id, a.song),
        // Forgotten, so the next visit asks again; until then the row keeps the track count.
        () => !known.delete(id),
      )
      known.set(id, wait)
      return wait
    })
    if (!waits.length) return
    let live = true
    void Promise.all(waits).then((ok) => live && ok.some(Boolean) && setLoaded((n) => n + 1))
    return () => void (live = false)
  }, [items, known, client])
  return items
}

/**
 * Shortcuts under the greeting (premium pass, Spotify's quick access): resume, liked songs, downloads and
 * the year's wrapped, then the latest albums to two rows of four on wide screens (three across hide
 * the last two); phones only round the shortcuts up to a pair, as "jump back in" comes right after.
 * Its own component, so the player's changes re-render the tiles and not the shelves.
 */
function Shortcuts({ recent, wrapYear, phone }: { recent: HomeItem[]; wrapYear?: number | null; phone: boolean }) {
  const player = usePlayer()
  const { client, notify } = useApp()
  const liked = Object.values(useHearts().songs ?? {})
  const downloads = Object.values(useKeptSongs())
  const tiles: ReactNode[] = []
  // The last session's track, until something plays.
  const song = player.current
  // Newer than that: what another device plays, or left off.
  const offer = useOffer()
  useEffect(lookForHandoff, [])
  const there = offer?.songs[offer.index]
  if (offer && there)
    tiles.push(
      <li key="handoff" data-key="handoff" className={s.tile} data-resume>
        <button className={s.tileLink} onClick={() => pickUp(player)}>
          <Cover id={there.coverArt} albumId={there.albumId} size={64} className={s.tileArt} />
          <TileText name={there.title} sub={offer.live ? `on ${offer.where}` : `${formatTime(offer.position)} · from ${offer.where}`} />
          <span className={cx(s.tilePlay, s.tilePlayOn)} aria-hidden="true">
            <I.Play />
          </span>
        </button>
      </li>,
    )
  if (player.waiting !== null && song)
    tiles.push(
      <li key="resume" data-key="resume" className={s.tile} data-resume>
        <button className={s.tileLink} onClick={player.toggle}>
          <Cover id={song.coverArt} albumId={song.albumId} size={64} className={s.tileArt} />
          <TileText name={song.title} sub={`resume · ${formatTime(player.waiting)}`} />
          <span className={cx(s.tilePlay, s.tilePlayOn)} aria-hidden="true">
            <I.Play />
          </span>
        </button>
      </li>,
    )
  if (liked.length)
    tiles.push(
      <li key="liked" className={s.tile}>
        <a className={s.tileLink} href={href('songs') + '?liked=1'}>
          <span className={cx(s.tileArt, s.tileIcon, s.likedArt)}>
            <I.Heart filled />
          </span>
          <TileText name="liked songs" sub={plural(liked.length, 'song')} />
        </a>
        <button className={cx(s.tilePlay, s.tilePlayOn)} aria-label="Shuffle liked songs" title="shuffle" onClick={() => player.playSongs(shuffled(liked))}>
          <I.Shuffle />
        </button>
      </li>,
    )
  // What plays without a connection. On a phone from the start, as the bar at the bottom has no room for it.
  if (canKeep() && (downloads.length || phone))
    tiles.push(
      <li key="downloads" className={s.tile}>
        <a className={s.tileLink} href={href('offline')}>
          <span className={cx(s.tileArt, s.tileIcon)}>
            <I.Keep />
          </span>
          <TileText name="downloads" sub={downloads.length ? plural(downloads.length, 'song') : 'music without a connection'} />
        </a>
        {downloads.length > 0 && (
          <button className={cx(s.tilePlay, s.tilePlayOn)} aria-label="Shuffle downloads" title="shuffle" onClick={() => player.playSongs(shuffled(downloads.map((x) => x.song)))}>
            <I.Shuffle />
          </button>
        )}
      </li>,
    )
  if (wrapYear)
    tiles.push(
      <li key="wrapped" className={s.tile}>
        <a className={s.tileLink} href={href('wrapped', String(wrapYear))}>
          <span className={cx(s.tileArt, s.tileIcon)}>
            <I.Gift />
          </span>
          <TileText name={`your ${wrapYear} wrapped`} sub="your year in music" />
        </a>
      </li>,
    )
  async function play(album: Album) {
    try {
      player.playSongs((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load album', 'error')
    }
  }
  for (const { album } of recent.slice(0, Math.max(0, (phone ? tiles.length + (tiles.length % 2) : 8) - tiles.length)))
    tiles.push(
      <li key={album.id} data-key={album.id} className={s.tile} data-album>
        <a className={s.tileLink} href={href('album', album.id)}>
          <Cover id={album.coverArt} albumId={album.id} size={64} eager className={s.tileArt} />
          <TileText name={album.name} sub={album.artist} />
        </a>
        <button className={s.tilePlay} aria-label={`Play ${album.name}`} onClick={() => void play(album)}>
          <I.Play />
        </button>
      </li>,
    )
  const menu = useMenu((el) => {
    const { key } = el.closest<HTMLElement>('[data-key]')?.dataset ?? {}
    if (key === 'handoff') return there && { song: there }
    if (key === 'resume') return song && { song }
    const item = recent.find((x) => x.album.id === key)
    return item && { album: item.album }
  })
  if (!tiles.length) return null
  return (
    <ul className={s.shortcuts} aria-label="Shortcuts" {...menu}>
      {tiles}
    </ul>
  )
}

const TileText = ({ name, sub }: { name: string; sub: string }) => (
  <span className={s.tileText}>
    <span className={s.tileName}>{name}</span>{' '}
    <span className={s.tileSub}>{sub}</span>
  </span>
)

/** Home's mixes. Its own component, so the background render can yield before and after it. */
function Mixes({ taste, plays, unheard, now, day }: { taste?: Taste; plays: AlbumPlay[]; unheard: Album[]; now: number; day: number }) {
  const { albums } = useLibrary()
  const mixRow = useMemo(() => (taste && albums ? mixes(plays, albums, taste, now, day) : []), [taste, plays, albums, now, day])
  return (mixRow.length > 0 || unheard.length > 0) && <MixStrip mixes={mixRow} unheard={unheard} day={day} />
}

/** unplayed albums near what you play, worked out once for the mixes' discovery card and the row after them; the scenes' stations in between. */
function Unheard({ rows, plays, now, day }: { rows?: Scrobble[]; plays: AlbumPlay[]; now: number; day: number }) {
  const { albums } = useLibrary()
  const taste = useTaste(rows, undefined, !!rows)
  const items = useMemo(() => (taste && albums ? unheard(plays, albums, taste.near, now, day) : []), [plays, taste, albums, now, day])
  const fresh = useMemo(() => items.map((i) => i.album), [items])
  return (
    <>
      <Mixes taste={taste} plays={plays} unheard={fresh} now={now} day={day} />
      {taste && <Stations taste={taste} />}
      {items.length > 0 && <AlbumStrip id="home-unheard" label="you haven't heard" items={items} />}
    </>
  )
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
  if (!fold) return <div className={s.social}>{body}</div>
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
  const { client } = useApp()
  const library = useLibrary()
  const user = client.credentials.username
  const wishes = useWishes()
  const [seen, setSeen] = useState(() => savedSeen(user))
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
  const menu = useMenu((el) => {
    const album = albumOf.get(news[rowOf(el)]?.id ?? '')
    return album && { album }
  })
  if (!news.length) return null
  return (
    <section className={s.news} aria-labelledby="home-news">
      <div className={s.newsHead}>
        <h2 id="home-news" className="section-title">
          your request is in
        </h2>
        <button className="icon-button" aria-label="Dismiss request news" title="dismiss" onClick={dismiss}>
          <I.Close />
        </button>
      </div>
      {/* The shortcuts' tiles: the album when the library has it, else the wishlist. */}
      <ul className={s.shortcuts} {...menu}>
        {news.map((w, i) => {
          const album = albumOf.get(w.id)
          return (
            <li key={w.id} data-i={i} className={s.tile}>
              <a className={s.tileLink} href={album ? href('album', album.id) : href('wishlist')}>
                <Cover id={album?.coverArt} albumId={album?.id} size={64} className={s.tileArt} />
                <TileText name={w.name} sub={w.artist} />
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
