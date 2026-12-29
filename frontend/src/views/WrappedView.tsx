import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../AppContext'
import type { Album, Song } from '../api/subsonic'
import { usePlayer } from '../player/PlayerContext'
import { albumGenres } from '../lib/facets'
import { trackKeys } from '../lib/normalise'
import { useLibrary } from '../lib/library'
import { usePlayHistory } from '../lib/scrobbles'
import { useAllSongs } from '../lib/songs'
import { useCredits } from '../lib/credits'
import { countsFor, songSeconds, type AlbumIds } from '../lib/playcounts'
import { isoDate, type Scrobble } from '../lib/stats'
import { wrapped, type Wrapped } from '../lib/wrapped'
import { hex, onFade, themeFromCover, themeVars } from '../lib/theme'
import { paintBars } from '../lib/native'
import { saveImage, wrappedImage, type WrappedImage } from '../lib/wrappedImage'
import { navigate } from '../lib/router'
import { cx, plural } from '../lib/format'
import { Cover, coverPx, GRID_COVER } from '../components/Cover'
import * as I from '../components/Icons'
import { focusedByPointer } from '../components/Shell'
import lib from '../components/Library.module.css'
import s from './Wrapped.module.css'

const fmt = (n: number) => Math.round(n).toLocaleString('en')
const pct = (share: number) => `${Math.round(share * 100)} %`
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`
const TYPE_MS = 28
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** "14 march", from a local "2026-03-14". */
const dayName = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y!, m! - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }).toLowerCase()
}

/** Leave the way you came, or home when the page was opened directly. */
const leave = () => ((history.state as { back?: boolean } | null)?.back ? history.back() : navigate('/home'))

/** Night owl from 22:00 to 05:00 or early bird from then to 08:00, whichever is more; under 10 % of plays, neither. */
function clockLine(c: Wrapped['clock']): string {
  if (Math.max(c.nightOwl, c.earlyBird) < 0.1) return 'you listen by day'
  if (c.nightOwl >= c.earlyBird) return `you’re a night owl: ${pct(c.nightOwl)} between 22:00 and 05:00`
  return `you’re an early bird: ${pct(c.earlyBird)} between 05:00 and 08:00`
}

/** Wrapped: a year of your play log as a full-screen story, each card in the colours of its album's cover. */
export function WrappedView({ year: param }: { year?: string }) {
  const history = usePlayHistory()
  const { albums } = useLibrary()
  const { songs } = useAllSongs()
  const year = /^\d{4}$/.test(param ?? '') ? Number(param) : new Date().getFullYear()
  const secondsOf = useMemo(() => songSeconds(songs ?? []), [songs])
  const byId = useMemo(() => new Map((albums ?? []).map((a) => [a.id, a])), [albums])
  const as = useCredits(history.rows)
  const data = useMemo(() => {
    if (!history.rows) return undefined
    const ids: AlbumIds = albums ? countsFor(history.rows, albums).ids : new Map()
    const albumOf = (r: Scrobble) => (r.album ? ids.get(r.artist)?.get(r.album) : undefined)
    const stylesOf = (id: string) => [...albumGenres(byId.get(id)!), ...(byId.get(id)!.moods ?? [])]
    return wrapped(history.rows, year, albumOf, secondsOf, stylesOf, as)
  }, [history.rows, albums, byId, year, secondsOf, as])

  if (!data)
    return (
      <section className={s.page}>
        <p className={s.prompt}>{history.error ? `can’t load your plays: ${history.error.message}` : 'loading your year…'}</p>
      </section>
    )
  if (!data.plays) return <NoData year={year} years={data.yearsWithData} />
  return createPortal(<Story key={year} data={data} byId={byId} songs={songs} />, document.body)
}

// The cards remount for the new year, so the year just picked takes focus back.
let picked = false

// In place, keeping the history entry's state, which says whether there is a page to go back to.
function pick(year: number) {
  picked = true
  history.replaceState(history.state, '', '#/wrapped/' + year)
  dispatchEvent(new HashChangeEvent('hashchange'))
}

function Years({ year, years }: { year: number; years: number[] }) {
  if (years.length < 2 && years[0] === year) return null
  return (
    <div className={lib.segmented} role="group" aria-label="year">
      {years.map((y) => (
        <button
          key={y}
          aria-pressed={y === year}
          ref={y === year && picked ? (b) => void (b && ((picked = false), b.focus({ preventScroll: true }))) : undefined}
          onClick={() => y !== year && pick(y)}
        >
          {y}
        </button>
      ))}
    </div>
  )
}

function NoData({ year, years }: { year: number; years: number[] }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('dialog[open]') && leave()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return (
    <section className={s.page}>
      <div className={s.empty}>
        <h1 className="sr-only">{year}, wrapped</h1>
        <p className={s.prompt}>wrapped --year {year}</p>
        <p>{years.length ? `no plays in ${year}. nothing to wrap.` : 'no plays yet. play something, then come back in december.'}</p>
        {years.length > 0 && (
          <div className={s.emptyYears}>
            <span className={s.faint}>years with plays</span>
            <Years year={year} years={years} />
          </div>
        )}
        <p>
          <button className="btn" onClick={leave}>
            leave
          </button>
        </p>
      </div>
    </section>
  )
}

/**
 * How a card uses its album's palette: `loud` fills it with the accent, `paper` with the text
 * colour and accent shapes, `dark` with the background and an accent for the type.
 */
type Tone = 'loud' | 'paper' | 'dark'

interface Card {
  key: string
  tone: Tone
  line: string
  albumId?: string
  /** Behind everything: big shapes, cut from the palette. */
  shape: ReactNode
  body: ReactNode
}

type Themes = Record<string, Record<string, string>>

/** Every card's palette, from its album's cover, before it is stepped to. */
function useThemes(ids: Array<string | undefined>, byId: Map<string, Album>): Themes {
  const { client } = useApp()
  const [themes, setThemes] = useState<Themes>({})
  const key = [...new Set(ids)].filter(Boolean).join()
  useEffect(() => {
    let live = true
    for (const id of key.split(',')) {
      const url = client.coverArtUrl(byId.get(id)?.coverArt, coverPx(GRID_COVER))
      if (url)
        themeFromCover(url).then(
          (t) => live && t && setThemes((x) => ({ ...x, [id]: themeVars(t) })),
          () => {},
        )
    }
    return () => void (live = false)
  }, [client, key, byId])
  return themes
}

function Story({ data, byId, songs }: { data: Wrapped; byId: Map<string, Album>; songs?: Song[] }) {
  const player = usePlayer()
  const cards = useMemo(() => buildCards(data, byId), [data, byId])
  // By key: a card that joins once the library is in doesn't change the one being read.
  const [key, setKey] = useState(cards[0]!.key)
  const at = Math.max(
    0,
    cards.findIndex((c) => c.key === key),
  )
  const card = cards[at]!
  const themes = useThemes(
    cards.map((c) => c.albumId),
    byId,
  )
  const step = (by: number) => setKey(cards[Math.min(cards.length - 1, Math.max(0, at + by))]!.key)
  const root = useRef<HTMLElement>(null)

  // The system's bars above and below are the card's colour, and fade with it (.story in the CSS): what it has right now.
  const ground = card.albumId ? themes[card.albumId]?.['--bg'] : undefined
  useEffect(() => {
    let frame = 0
    const until = performance.now() + 500
    const follow = () => {
      const [r, g, b] = getComputedStyle(root.current!).backgroundColor.match(/[\d.]+/g)!.map(Number)
      paintBars(hex([Math.round(r!), Math.round(g!), Math.round(b!)]))
      if (performance.now() < until) frame = requestAnimationFrame(follow)
    }
    follow()
    // A card without an album has the page's colours, which can change behind it.
    const off = onFade(follow)
    return () => (cancelAnimationFrame(frame), off())
  }, [ground, card.tone])
  useEffect(() => () => paintBars(), [])

  // It covers the app, so the app is out of reach until it goes; focus starts here.
  useLayoutEffect(() => {
    const shell = document.querySelector('main')?.parentElement
    shell?.setAttribute('inert', '')
    // The year just picked keeps focus (Years).
    if (!root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true })
    return () => shell?.removeAttribute('inert')
  }, [])

  // A focused button that left with its card would leave focus on the page behind.
  useEffect(() => {
    if (document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  }, [at])

  // Capture, before the shell's shortcuts turn Space and the arrows into play/pause and seeking.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      const t = e.target as HTMLElement
      // Enter and Space keep pressing a keyboard-focused button (the year picker, back and next);
      // after a click they step on, as the shell would otherwise take Space for play / pause.
      const onControl = !!t.closest('button, a') && !focusedByPointer()
      if (e.key === 'ArrowRight' || (!onControl && (e.key === ' ' || e.key === 'Enter'))) step(1)
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'Escape') leave()
      // Letters would open search in the app underneath, which is inert.
      else return void (e.key.length === 1 && e.key !== ' ' && e.stopPropagation())
      e.preventDefault()
      e.stopPropagation()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  })

  // A tap steps on, on the card's left third back.
  function tap(e: MouseEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest('button, a')) return
    step(e.clientX < innerWidth / 3 ? -1 : 1)
  }

  /** The year's top songs the library still has, in order. */
  const topSongs = useMemo(() => {
    const found = new Map<string, Song>()
    for (const x of songs ?? []) {
      const k = trackKeys(x.artist, x.title).base
      if (!found.has(k)) found.set(k, x)
    }
    return data.topSongs.flatMap((x) => found.get(trackKeys(x.artist, x.track).base) ?? [])
  }, [songs, data])

  return (
    <section
      ref={root}
      tabIndex={-1}
      className={s.story}
      data-tone={card.tone}
      style={(card.albumId ? themes[card.albumId] : undefined) as CSSProperties}
      aria-roledescription="story"
      aria-label={`${data.year}, wrapped`}
      onClick={tap}
    >
      <h1 className="sr-only">{data.year}, wrapped</h1>
      <div key={`${card.key} shape`} className={s.shape} aria-hidden="true">
        {card.shape}
      </div>
      <header className={s.top}>
        <div className={s.segments} role="img" aria-label={`card ${at + 1} of ${cards.length}`}>
          {cards.map((c, i) => (
            <span key={c.key} data-on={i <= at || undefined} />
          ))}
        </div>
        <div className={s.controls}>
          <button className={s.round} onClick={() => step(-1)} disabled={at === 0} aria-label="previous card">
            <I.Back />
          </button>
          <button className={s.round} onClick={() => step(1)} disabled={at === cards.length - 1} aria-label="next card">
            <I.Forward />
          </button>
          <Years year={data.year} years={data.yearsWithData} />
          {player.current && (
            <button className={cx(s.round, s.end)} onClick={player.toggle} aria-label={player.playing ? 'Pause' : 'Play'}>
              {player.playing ? <I.Pause /> : <I.Play />}
            </button>
          )}
          <button className={cx(s.round, !player.current && s.end)} onClick={leave} aria-label="leave wrapped" title="leave · esc">
            <I.Close />
          </button>
        </div>
      </header>
      <article key={card.key} className={s.card}>
        <Line text={card.line} />
        <div className={s.body}>{card.body}</div>
        {card.key === 'songs' && topSongs.length > 0 && (
          <button className={s.cta} onClick={() => player.playSongs(topSongs)}>
            <I.Play /> play them
          </button>
        )}
      </article>
      <p className="sr-only" aria-live="polite">
        {`${at + 1} of ${cards.length}: ${card.line}`}
      </p>
    </section>
  )
}

/** The headline types itself out; at once under reduced motion. */
function Line({ text }: { text: string }) {
  const [n, setN] = useState(() => (reduced() ? text.length : 0))
  useEffect(() => {
    if (n >= text.length) return
    let i = n
    const id = setInterval(() => {
      setN(++i)
      if (i >= text.length) clearInterval(id)
    }, TYPE_MS)
    return () => clearInterval(id)
    // Once per card: the card is keyed, so a new headline is a new Line.
  }, [])
  return (
    <h2 className={s.line}>
      <span className="sr-only">{text}</span>
      <span aria-hidden className={cx(n < text.length && 'cursor')}>
        {text.slice(0, n)}
      </span>
    </h2>
  )
}

/**
 * Type as large as its longest word and its number of words let it be: the font is monospaced, so
 * the width is known without measuring. `echo` stacks outlined copies above it.
 */
function Loud({ children: text, echo, room = 52 }: { children: string; echo?: boolean; /** The height it may take, in svh. */ room?: number }) {
  const words = text.split(/\s+/)
  // Short words share a line, up to the length of the longest.
  const wide = Math.max(echo ? 2 : 4, ...words.map((w) => [...w].length))
  let lines = 1
  let used = 0
  for (const w of words) {
    const len = [...w].length
    if (used && used + 1 + len > wide) (lines++, (used = len))
    else used += (used ? 1 : 0) + len
  }
  return (
    <div className={s.fit}>
      <p className={s.loud} data-echo={echo || undefined} style={{ '--ch': wide, '--lines': lines, '--lh': lines > 1 ? 0.98 : 0.86, '--room': `${room}svh` } as CSSProperties}>
        {echo && [3, 2, 1].map((i) => <span key={i} className={s.echo} style={{ '--i': i } as CSSProperties} aria-hidden="true">{text}</span>)}
        <span>{text}</span>
      </p>
    </div>
  )
}

/** Small text on a strip of its own, as if cut out and pasted on: readable over any shape. */
const Strip = ({ children }: { children: ReactNode }) => (
  <p className={s.strip}>
    <span>{children}</span>
  </p>
)

/** A cover cut out and pasted on, a little askew. */
function Cut({ albumId, byId, tilt = 0, className }: { albumId?: string; byId: Map<string, Album>; tilt?: number; className?: string }) {
  const album = albumId ? byId.get(albumId) : undefined
  return (
    <div className={cx(s.cut, className)} style={{ '--tilt': `${tilt}deg` } as CSSProperties}>
      {album ? <Cover id={album.coverArt} albumId={album.id} size={560} eager /> : <I.Disc />}
    </div>
  )
}

/** Sun rays from a corner, stepped like pixels aren't: the one smooth shape. */
const Rays = () => (
  <svg viewBox="0 0 100 100" preserveAspectRatio="xMaxYMin slice" className={s.spin}>
    {Array.from({ length: 18 }, (_, i) => (
      <path key={i} d="M50 50 L150 41 L150 59 Z" transform={`rotate(${i * 20} 50 50)`} />
    ))}
  </svg>
)
const Rings = () => (
  <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
    {[62, 48, 34, 20].map((r, i) => (
      <circle key={r} cx="78" cy="46" r={r} fill={i % 2 ? 'var(--ground)' : 'currentColor'} style={{ '--i': i } as CSSProperties} className={s.pop} />
    ))}
  </svg>
)
/** Stairs of blocks, a skyline from the terminal's ▁▂▃▄▅▆▇█. */
const Stairs = () => (
  <div className={s.stairs}>
    {[2, 3, 5, 4, 7, 6, 9, 12, 10, 14, 17, 20].map((n, i) => (
      <span key={i} style={{ height: `${n * 5}%`, '--i': i } as CSSProperties} />
    ))}
  </div>
)
const Checks = () => <div className={s.checks} />
/** A name over and over, in rows that drift. */
const Wall = ({ text }: { text: string }) => (
  <div className={s.wall}>
    {Array.from({ length: 9 }, (_, i) => (
      <p key={i}>{`${text} `.repeat(Math.ceil(120 / (text.length + 1)))}</p>
    ))}
  </div>
)

function buildCards(w: Wrapped, byId: Map<string, Album>): Card[] {
  const [artist, ...moreArtists] = w.topArtists
  const [album] = w.topAlbums
  const [song] = w.topSongs
  const covers = [...new Set([...w.topAlbums, ...w.topArtists, ...w.topSongs].map((x) => x.albumId))].filter((id) => id && byId.has(id)) as string[]
  // A different album's colours from card to card, where there are enough of them.
  const cover = (i: number) => covers[i % Math.max(1, covers.length)]
  const cards: Array<Card | false | undefined> = [
    {
      key: 'cover',
      tone: 'loud',
      line: 'your year in music',
      albumId: cover(0),
      shape: <Rays />,
      body: (
        <div className={s.opening}>
          <Loud echo room={52}>
            {String(w.year)}
          </Loud>
          <div className={s.scatter} aria-hidden="true">
            {covers.slice(0, 5).map((id, i) => (
              <Cut key={id} albumId={id} byId={byId} tilt={[-7, 5, -3, 8, -5][i]} />
            ))}
          </div>
          <Strip>wrapped, from {fmt(w.plays)} {w.plays === 1 ? 'play' : 'plays'}</Strip>
        </div>
      ),
    },
    w.firstSong && {
      key: 'first',
      tone: 'dark',
      line: `it all began on ${dayName(isoDate(new Date(w.firstSong.at * 1000)))} at ${new Date(w.firstSong.at * 1000).toTimeString().slice(0, 5)}, with`,
      albumId: w.firstSong.song.albumId ?? cover(4),
      shape: <Rays />,
      body: (
        <div className={s.duo}>
          <Cut albumId={w.firstSong.song.albumId} byId={byId} tilt={5} className={s.hero} />
          <div className={s.low}>
            <Loud room={40}>{w.firstSong.song.track}</Loud>
            <Strip>{w.firstSong.song.artist}</Strip>
          </div>
        </div>
      ),
    },
    {
      key: 'minutes',
      tone: 'paper',
      line: 'you listened for',
      albumId: cover(1),
      shape: <Stairs />,
      body: (
        <div className={s.low}>
          <Loud echo room={60}>{fmt(w.hours * 60)}</Loud>
          <Strip>{Math.round(w.hours * 60) === 1 ? 'minute' : 'minutes'}</Strip>
          <Strip>
            that’s {fmt(w.hours)} hours on {fmt(w.days)} days, {Math.round((w.hours * 60) / Math.max(1, w.days))} min a day
          </Strip>
        </div>
      ),
    },
    artist && {
      key: 'artist',
      tone: 'dark',
      line: 'the artist you couldn’t stop playing',
      albumId: artist.albumId,
      shape: <Wall text={artist.name} />,
      body: (
        <div className={s.duo}>
          <Cut albumId={artist.albumId} byId={byId} tilt={-4} className={s.hero} />
          <div className={s.low}>
            <Loud room={34}>{artist.name}</Loud>
            <Strip>
              {plural(artist.plays, 'play')} · {artist.top.track} on repeat, {artist.top.plays}×
            </Strip>
            {moreArtists.length > 0 && (
              <ol className={s.runners} start={2}>
                {moreArtists.map((a, i) => (
                  <li key={a.name}>
                    <b>{i + 2}</b> {a.name}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      ),
    },
    song && {
      key: 'songs',
      tone: 'loud',
      line: w.topSongs.length > 1 ? `the ${w.topSongs.length} songs of your year` : 'the song of your year',
      albumId: song.albumId ?? cover(2),
      shape: <Checks />,
      body: (
        <ol className={s.songs}>
          {w.topSongs.map((x, i) => (
            <li key={x.artist + x.track} style={{ '--i': i } as CSSProperties}>
              <span className={s.rank}>{i + 1}</span>
              <Cut albumId={x.albumId} byId={byId} tilt={i % 2 ? 3 : -3} />
              <span className={s.songText}>
                <span className={s.songTitle}>{x.track}</span>
                <span className={s.songBy}>{x.artist}</span>
              </span>
              <span className={s.times}>{fmt(x.plays)}×</span>
            </li>
          ))}
        </ol>
      ),
    },
    w.loopDay &&
      w.loopDay.count > 3 && {
        key: 'loop',
        tone: 'dark',
        line: `on ${dayName(w.loopDay.date)}, one song wouldn’t let go`,
        albumId: w.loopDay.song.albumId ?? cover(3),
        shape: <Wall text={w.loopDay.song.track} />,
        body: (
          <div className={s.duo}>
            <div className={s.stackOf} aria-hidden="true">
              {/* A sleeve a play, up to what a fan can hold. */}
              {Array.from({ length: Math.min(w.loopDay.count, 24) }, (_, i) => (
                <Cut key={i} albumId={w.loopDay!.song.albumId} byId={byId} tilt={(i / (Math.min(w.loopDay!.count, 24) - 1)) * 40 - 26} />
              ))}
            </div>
            <div className={s.low}>
              <Loud room={40}>{`${w.loopDay.count}×`}</Loud>
              <Strip>{w.loopDay.song.track}</Strip>
              <Strip>{w.loopDay.song.artist}</Strip>
            </div>
          </div>
        ),
      },
    album && {
      key: 'albums',
      tone: 'paper',
      line: w.topAlbums.length > 1 ? `your ${w.topAlbums.length} albums of the year` : 'your album of the year',
      albumId: cover(1) === album.albumId ? cover(2) : cover(1),
      shape: <Rings />,
      body: (
        <ol className={s.mosaic} data-n={w.topAlbums.length}>
          {w.topAlbums.map((a, i) => (
            <li key={a.artist + a.album} style={{ '--i': i } as CSSProperties}>
              {a.albumId && byId.has(a.albumId) ? <Cover id={byId.get(a.albumId)!.coverArt} albumId={a.albumId} size={i ? GRID_COVER : 560} eager /> : <span className={s.noArt}>♪</span>}
              <span className={s.tag}>
                <b>{i + 1}</b> {a.album}
                <small>
                  {a.artist}
                  <span className={s.tagPlays}> · {plural(a.plays, 'play')}</span>
                </small>
              </span>
            </li>
          ))}
        </ol>
      ),
    },
    w.styles.length > 1 && {
      key: 'styles',
      tone: 'dark',
      line: 'what it sounded like',
      albumId: cover(3),
      shape: null,
      body: (
        <ol className={s.styles}>
          {w.styles.map((x, i) => (
            // The bar's share of the widest, never too thin to name.
            <li key={x.name} style={{ '--i': i, '--w': `${Math.max(12, (x.share / w.styles[0]!.share) * 100)}%`, '--ch': Math.max(...w.styles.map((y) => [...y.name].length)) } as CSSProperties}>
              <span>{x.name}</span>
              <span className={s.times}>{pct(x.share)}</span>
            </li>
          ))}
        </ol>
      ),
    },
    {
      key: 'clock',
      tone: 'loud',
      line: clockLine(w.clock),
      albumId: cover(4),
      shape: null,
      body: <Clock w={w} />,
    },
    {
      key: 'streak',
      tone: 'paper',
      line: 'your longest run without a day off',
      albumId: cover(2),
      shape: null,
      body: (
        <div className={s.low}>
          <Loud room={58}>{plural(w.longestStreak, 'day')}</Loud>
          <Year w={w} />
          <Strip>
            {w.longestStreak > 1 && `from ${dayName(dateOf(w, w.streakFrom))} to ${dayName(dateOf(w, w.streakFrom + w.longestStreak - 1))} · `}
            {fmt(w.days)} days with music in all
          </Strip>
        </div>
      ),
    },
    {
      key: 'new',
      tone: 'dark',
      line: w.newArtists.count ? 'you let someone new in' : 'you stayed with the ones you knew',
      albumId: w.newArtists.examples[0]?.albumId ?? cover(3),
      shape: <Rings />,
      body: (
        <div className={s.duo}>
          <div className={s.low}>
            <Loud room={56}>
              {fmt(w.newArtists.count)}
            </Loud>
            <Strip>{w.newArtists.count === 1 ? 'artist you’d never played before' : 'artists you’d never played before'}</Strip>
          </div>
          {w.newArtists.count > 0 && (
            <ul className={s.faces}>
              {w.newArtists.examples.map((a, i) => (
                <li key={a.name}>
                  <Cut albumId={a.albumId} byId={byId} tilt={[-6, 4, -2][i]} />
                  <Strip>{a.name}</Strip>
                </li>
              ))}
            </ul>
          )}
        </div>
      ),
    },
    { key: 'summary', tone: 'loud', line: 'the whole year, to keep', albumId: cover(0), shape: <Checks />, body: <Summary w={w} byId={byId} covers={covers} /> },
  ]
  return cards.filter((c): c is Card => !!c)
}

/** The local date of day `i` of the year, as "2026-03-14". */
const dateOf = (w: Wrapped, i: number) => isoDate(new Date(w.year, 0, 1 + i))

/** The day as a dial, midnight on top: a wedge an hour, as long as it was busy, the busiest in full colour. */
function Clock({ w }: { w: Wrapped }) {
  const max = Math.max(...w.clock.hours)
  const point = (r: number, h: number) => {
    const a = (h / 24) * 2 * Math.PI - Math.PI / 2
    return `${(100 + r * Math.cos(a)).toFixed(2)} ${(100 + r * Math.sin(a)).toFixed(2)}`
  }
  return (
    <div className={s.duo}>
      <svg className={s.dial} viewBox="-12 -12 224 224" role="img" aria-label={`plays per hour, most at ${hh(w.clock.peakHour)}`}>
        <circle cx="100" cy="100" r="96" className={s.dialEdge} />
        {w.clock.hours.map((n, h) => {
          const r = 30 + 66 * Math.sqrt(n / max)
          return n > 0 && <path key={h} data-peak={h === w.clock.peakHour || undefined} style={{ '--i': h } as CSSProperties} d={`M${point(28, h + 0.06)} L${point(r, h + 0.06)} A${r} ${r} 0 0 1 ${point(r, h + 0.94)} L${point(28, h + 0.94)} A28 28 0 0 0 ${point(28, h + 0.06)}Z`} />
        })}
        {[0, 6, 12, 18].map((h) => {
          const [x, y] = point(105, h).split(' ')
          return (
            <text key={h} x={x} y={y} textAnchor="middle" dominantBaseline="central">
              {String(h).padStart(2, '0')}
            </text>
          )
        })}
      </svg>
      <div className={s.low}>
        <Loud room={36}>{hh(w.clock.peakHour)}</Loud>
        <Strip>your busiest hour, with {pct(w.clock.hours[w.clock.peakHour]! / w.plays)} of your plays</Strip>
      </div>
    </div>
  )
}

/** Every day of the year as a pixel, a week a column: the more plays the more solid, the longest run in the accent. */
function Year({ w }: { w: Wrapped }) {
  const max = Math.max(...w.calendar)
  const offset = (new Date(w.year, 0, 1).getDay() + 6) % 7 // Monday first
  return (
    <div className={s.yearBox}>
      <div className={s.year} role="img" aria-label={`${fmt(w.days)} of ${w.calendar.length} days with plays`}>
        {w.calendar.map((n, i) => (
          <span
            key={i}
            data-run={(i >= w.streakFrom && i < w.streakFrom + w.longestStreak) || undefined}
            style={{ gridRowStart: i ? undefined : offset + 1, '--a': n ? 0.35 + 0.65 * Math.sqrt(n / max) : 0.1 } as CSSProperties}
          />
        ))}
      </div>
      <div className={s.months} aria-hidden="true">
        {Array.from({ length: 12 }, (_, m) => {
          const day = Math.round((Date.UTC(w.year, m, 1) - Date.UTC(w.year, 0, 1)) / 86_400_000)
          return (
            <span key={m} style={{ left: `${(Math.floor((day + offset) / 7) / Math.ceil((w.calendar.length + offset) / 7)) * 100}%` }}>
              {new Date(w.year, m, 1).toLocaleDateString('en-GB', { month: 'short' }).toLowerCase()}
            </span>
          )
        })}
      </div>
    </div>
  )
}

/** The last card: the poster to keep, as it will be saved, and what is on it in words. */
function Summary({ w, byId, covers }: { w: Wrapped; byId: Map<string, Album>; covers: string[] }) {
  const { client, notify } = useApp()
  const ref = useRef<HTMLDivElement>(null)
  const [poster, setPoster] = useState<{ blob: Blob; url: string }>()
  const facts: Array<[string, string]> = [
    [fmt(w.hours * 60), 'minutes'],
    [fmt(w.plays), 'plays'],
    [w.styles[0]?.name ?? `${fmt(w.newArtists.count)}`, w.styles[0] ? 'top style' : 'new artists'],
    [plural(w.longestStreak, 'day'), 'longest streak'],
  ]
  const image = (): WrappedImage => ({
    year: w.year,
    facts,
    covers: covers.slice(0, 5).map((id) => client.coverArtUrl(byId.get(id)?.coverArt, coverPx(560))!),
    artists: w.topArtists.map((a) => a.name),
    albums: w.topAlbums.map((a) => a.album),
  })
  // Drawn once the card's palette is in (its colours crossfade over 400 ms), and again if what is on
  // it changes: the library's covers and song lengths can come in late.
  const content = JSON.stringify(image())
  useEffect(() => {
    let live = true
    let url: string | undefined
    const id = setTimeout(async () => {
      try {
        const blob = await wrappedImage(image(), ref.current!.closest('section')!)
        if (!live) return
        url = URL.createObjectURL(blob)
        setPoster({ blob, url })
      } catch (err) {
        if (live) notify(`couldn’t draw the image: ${(err as Error).message}`, 'error')
      }
    }, 500)
    return () => {
      live = false
      clearTimeout(id)
      setPoster(undefined)
      if (url) URL.revokeObjectURL(url)
    }
  }, [content])
  const coarse = matchMedia('(pointer: coarse)').matches
  return (
    <div className={s.duo} ref={ref}>
      <div className={s.poster} data-ready={!!poster || undefined}>
        {poster && <img src={poster.url} alt={`${w.year} wrapped, as a poster`} />}
      </div>
      <div className={s.low}>
        <dl className={s.facts}>
          {facts.map(([v, label]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <button className={s.cta} disabled={!poster} onClick={() => poster && void saveImage(poster.blob, `wrapped-${w.year}.png`).catch((err: Error) => notify(`couldn’t save the image: ${err.message}`, 'error'))}>
          <I.Down /> {coarse ? 'share the poster' : 'save the poster'}
        </button>
      </div>
    </div>
  )
}
