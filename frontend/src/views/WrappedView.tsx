import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useApp } from '../AppContext'
import type { Album } from '../api/subsonic'
import { useLibrary } from '../lib/library'
import { usePlayHistory } from '../lib/scrobbles'
import { useAllSongs } from '../lib/songs'
import { countsFor, songSeconds, type AlbumIds } from '../lib/playcounts'
import { isoDate, textBar, type Scrobble } from '../lib/stats'
import { wrapped, type Wrapped, type WrappedSong } from '../lib/wrapped'
import { themeFromCover, themeVars } from '../lib/theme'
import { saveImage, wrappedImage, type WrappedImage } from '../lib/wrappedImage'
import { navigate } from '../lib/router'
import { cx } from '../lib/format'
import { Cover, coverPx, GRID_COVER } from '../components/Cover'
import { Arrow } from '../components/Shortcuts'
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

/** Night owl from 22:00 or early bird before 08:00, whichever is more; under 10 % of plays, neither. */
function clockLine(c: Wrapped['clock']): [big: string, label: string, line: string] {
  if (Math.max(c.nightOwl, c.earlyBird) < 0.1) return [hh(c.peakHour), 'busiest hour', `you listen by day: busiest at ${hh(c.peakHour)}`]
  if (c.nightOwl >= c.earlyBird) return [pct(c.nightOwl), 'after 22:00', `you’re a night owl: ${pct(c.nightOwl)} after 22:00`]
  return [pct(c.earlyBird), 'before 08:00', `you’re an early bird: ${pct(c.earlyBird)} before 08:00`]
}

/** Wrapped: a year of your play log as cards to step through, each coloured from its album's cover. */
export function WrappedView({ year: param }: { year?: string }) {
  const history = usePlayHistory()
  const { albums } = useLibrary()
  const { songs } = useAllSongs()
  const year = /^\d{4}$/.test(param ?? '') ? Number(param) : new Date().getFullYear()
  const secondsOf = useMemo(() => songSeconds(songs ?? []), [songs])
  const byId = useMemo(() => new Map((albums ?? []).map((a) => [a.id, a])), [albums])
  const data = useMemo(() => {
    if (!history.rows) return undefined
    const ids: AlbumIds = albums ? countsFor(history.rows, albums).ids : new Map()
    const albumOf = (r: Scrobble) => (r.album ? ids.get(r.artist)?.get(r.album) : undefined)
    return wrapped(history.rows, year, albumOf, secondsOf)
  }, [history.rows, albums, year, secondsOf])

  if (!data)
    return (
      <section className={s.page}>
        <p className={s.prompt}>{history.error ? `can’t load your plays: ${history.error.message}` : 'loading your year…'}</p>
      </section>
    )
  if (!data.plays) return <NoData year={year} years={data.yearsWithData} />
  return <Cards key={year} data={data} byId={byId} />
}

// The cards remount for the new year, so the year just picked takes focus back.
let picked = false

function Years({ year, years }: { year: number; years: number[] }) {
  if (years.length < 2 && years[0] === year) return null
  return (
    <div className={lib.segmented} role="group" aria-label="year">
      {years.map((y) => (
        <button
          key={y}
          aria-pressed={y === year}
          ref={y === year && picked ? (b) => void (b && ((picked = false), b.focus({ preventScroll: true }))) : undefined}
          onClick={() => ((picked = true), location.replace('#/wrapped/' + y))}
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

interface Card {
  key: string
  line: string
  albumId?: string
  body: ReactNode
}

function Cards({ data, byId }: { data: Wrapped; byId: Map<string, Album> }) {
  const [at, setAt] = useState(0)
  const cards = useMemo(() => buildCards(data, byId), [data, byId])
  const card = cards[at]!
  const step = (by: number) => setAt((i) => Math.min(cards.length - 1, Math.max(0, i + by)))

  // Capture, before the shell's shortcuts turn Space and the arrows into play/pause and seeking.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]')) return
      // Enter and Space keep pressing a keyboard-focused button (the year picker, back and next);
      // after a click they step on, as the shell would otherwise take Space for play / pause.
      const onControl = !!t.closest('button, a') && !focusedByPointer()
      if (e.key === 'ArrowRight' || (!onControl && (e.key === ' ' || e.key === 'Enter'))) step(1)
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'Escape') leave()
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  })

  // A tap on the card's right half steps on, on its left half back.
  function tap(e: MouseEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest('button, a')) return
    const r = e.currentTarget.getBoundingClientRect()
    step(e.clientX - r.left < r.width / 2 ? -1 : 1)
  }

  const pips = '■'.repeat(at + 1) + '□'.repeat(cards.length - at - 1)
  return (
    <section className={s.page} aria-roledescription="story" aria-label={`${data.year}, wrapped`}>
      {/* The cards show no title; a page change focuses this one. */}
      <h1 className="sr-only">{data.year}, wrapped</h1>
      <div className={s.bar}>
        <div className={s.pager}>
          <button className={s.arrow} onClick={() => step(-1)} disabled={at === 0} aria-label="previous card">
            ◂
          </button>
          <span className={s.pips} role="img" aria-label={`card ${at + 1} of ${cards.length}`}>
            [{pips}]
          </span>
          <button className={s.arrow} onClick={() => step(1)} disabled={at === cards.length - 1} aria-label="next card">
            ▸
          </button>
        </div>
        <Years year={data.year} years={data.yearsWithData} />
      </div>
      <Painted albumId={card.albumId} byId={byId} className={s.card} onClick={tap}>
        <Line key={card.key} text={card.line}>
          {card.body}
        </Line>
      </Painted>
      <p className="sr-only" aria-live="polite">
        {`${at + 1} of ${cards.length}: ${card.line}`}
      </p>
      <p className={s.hint} aria-hidden>
        <Arrow to="right" /> space next · <Arrow to="left" /> back · esc leave
      </p>
    </section>
  )
}

/** The card's own palette, from its album's cover; the app's theme while it loads or without one. */
function Painted({ albumId, byId, className, onClick, children }: { albumId?: string; byId: Map<string, Album>; className?: string; onClick?: (e: MouseEvent<HTMLElement>) => void; children: ReactNode }) {
  const { client } = useApp()
  const cover = albumId ? byId.get(albumId)?.coverArt : undefined
  const [vars, setVars] = useState<{ cover?: string; vars?: Record<string, string> }>({})
  useEffect(() => {
    const url = cover && client.coverArtUrl(cover, coverPx(GRID_COVER))
    if (!url) return
    let live = true
    void themeFromCover(url).then(
      (t) => live && setVars({ cover, vars: t ? themeVars(t) : undefined }),
      () => {},
    )
    return () => void (live = false)
  }, [client, cover])
  return (
    <article className={className} style={(vars.cover === cover ? vars.vars : undefined) as CSSProperties} onClick={onClick}>
      {children}
    </article>
  )
}

/** The headline types itself out (at once under reduced motion), then the body lands. */
function Line({ text, children }: { text: string; children: ReactNode }) {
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
  const done = n >= text.length
  return (
    <>
      <h2 className={s.line}>
        <span className="sr-only">{text}</span>
        <span aria-hidden className={cx(!done && 'cursor')}>
          {text.slice(0, n)}
        </span>
      </h2>
      <div className={s.body} data-shown={done || undefined}>
        {children}
      </div>
    </>
  )
}

const Big = ({ value, unit }: { value: string; unit?: string }) => (
  <p className={s.big}>
    {value}
    {unit && <span className={s.unit}> {unit}</span>}
  </p>
)

const SongLine = ({ song }: { song: WrappedSong }) => (
  <p className={s.song}>
    <span className={s.title}>{song.track}</span>
    <span className={s.faint}>{song.artist}</span>
  </p>
)

function Art({ albumId, byId, small }: { albumId?: string; byId: Map<string, Album>; small?: boolean }) {
  const album = albumId ? byId.get(albumId) : undefined
  return <div className={small ? s.thumb : s.art}>{album ? <Cover id={album.coverArt} size={GRID_COVER} eager /> : <span aria-hidden>♪</span>}</div>
}

function buildCards(w: Wrapped, byId: Map<string, Album>): Card[] {
  const [artist, ...moreArtists] = w.topArtists
  const album = w.topAlbums[0]
  const cards: Array<Card | false | undefined> = [
    {
      key: 'hours',
      line: `in ${w.year} you listened for`,
      albumId: album?.albumId,
      body: (
        <>
          <Big value={fmt(w.hours)} unit={w.hours >= 1.5 ? 'hours' : 'hour'} />
          <p className={s.sub}>
            {fmt(w.plays)} plays across {fmt(w.days)} days, about {Math.round((w.hours * 60) / Math.max(1, w.days))} min a day
          </p>
        </>
      ),
    },
    artist && {
      key: 'artist',
      line: 'the artist you played most',
      albumId: artist.albumId,
      body: (
        <div className={s.split}>
          <Art albumId={artist.albumId} byId={byId} />
          <div className={s.stack}>
            <p className={s.name}>{artist.name}</p>
            <p className={s.sub}>
              {fmt(artist.plays)} plays · on repeat: {artist.top.track} <span className={s.faint}>×{artist.top.plays}</span>
            </p>
            {moreArtists.length > 0 && (
              <ol className={s.ranks} start={2}>
                {moreArtists.map((a) => (
                  <li key={a.name}>
                    <span className={s.title}>{a.name}</span>
                    <span className={s.faint}>{a.top.track}</span>
                    <span className={s.count}>{fmt(a.plays)}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      ),
    },
    album && {
      key: 'albums',
      line: `your top ${w.topAlbums.length > 1 ? w.topAlbums.length + ' albums' : 'album'}`,
      albumId: album.albumId,
      body: (
        <ol className={s.albums}>
          {w.topAlbums.map((a) => (
            <li key={a.artist + a.album}>
              <Art albumId={a.albumId} byId={byId} small />
              <span className={s.albumText}>
                <span className={s.title}>{a.album}</span>
                <span className={s.faint}>{a.artist}</span>
              </span>
              <span className={s.meter} aria-hidden>
                {textBar(a.plays, album.plays, 12)}
              </span>
              <span className={s.count}>{fmt(a.plays)}</span>
            </li>
          ))}
        </ol>
      ),
    },
    w.loopDay && {
      key: 'loop',
      line: `on ${dayName(w.loopDay.date)}, one song wouldn’t let go`,
      albumId: w.loopDay.song.albumId,
      body: (
        <div className={s.split}>
          <Art albumId={w.loopDay.song.albumId} byId={byId} />
          <div className={s.stack}>
            <Big value={`${w.loopDay.count}×`} />
            <SongLine song={w.loopDay.song} />
            <p className={s.loop} aria-hidden>
              {'↻ '.repeat(Math.min(w.loopDay.count, 40))}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'new',
      line: w.newArtists.count ? 'artists you heard for the first time' : 'no new artists this year',
      albumId: w.newArtists.examples[0]?.albumId,
      body: (
        <>
          <Big value={fmt(w.newArtists.count)} unit={w.newArtists.count === 1 ? 'new artist' : 'new artists'} />
          <p className={s.sub}>{w.newArtists.count ? `like ${w.newArtists.examples.map((a) => a.name).join(', ')}${w.newArtists.count > w.newArtists.examples.length ? ' and more' : ''}` : 'you stayed with the ones you knew.'}</p>
        </>
      ),
    },
    {
      key: 'clock',
      line: clockLine(w.clock)[2],
      albumId: w.topSong?.albumId,
      body: <Clock w={w} />,
    },
    {
      key: 'streak',
      line: 'your longest run of days in a row',
      albumId: (w.topAlbums[1] ?? album)?.albumId,
      body: (
        <>
          <Big value={fmt(w.longestStreak)} unit={w.longestStreak === 1 ? 'day' : 'days'} />
          <p className={s.run} aria-hidden>
            {'■'.repeat(Math.min(w.longestStreak, 120))}
          </p>
          <p className={s.sub}>you played on {fmt(w.days)} days this year</p>
        </>
      ),
    },
    w.firstSong && {
      key: 'first',
      line: `your year began on ${dayName(isoDate(new Date(w.firstSong.at * 1000)))} at ${new Date(w.firstSong.at * 1000).toTimeString().slice(0, 5)} with`,
      albumId: w.firstSong.song.albumId,
      body: (
        <div className={s.split}>
          <Art albumId={w.firstSong.song.albumId} byId={byId} />
          <div className={s.stack}>
            <p className={s.name}>{w.firstSong.song.track}</p>
            <p className={s.sub}>{w.firstSong.song.artist}</p>
          </div>
        </div>
      ),
    },
    { key: 'summary', line: 'the whole year, on one screen', albumId: album?.albumId, body: <Summary w={w} byId={byId} /> },
  ]
  return cards.filter((c): c is Card => !!c)
}

/** Plays per hour as bars in eighths, like block characters, the peak lit. */
function Clock({ w }: { w: Wrapped }) {
  const max = Math.max(...w.clock.hours)
  return (
    <>
      <div className={s.clockBox}>
        <div className={s.clock} role="img" aria-label={`plays per hour, most at ${hh(w.clock.peakHour)}`}>
          {w.clock.hours.map((n, h) => (
            <span
              key={h}
              data-peak={h === w.clock.peakHour || undefined}
              data-night={h >= 22 || h < 8 || undefined}
              style={{ height: n ? `${Math.min(8, Math.floor((n / max) * 8) + 1) * 12.5}%` : 0 }}
            />
          ))}
        </div>
      </div>
      <p className={s.clockTicks} aria-hidden>
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>23</span>
      </p>
      <p className={s.sub}>
        busiest at {hh(w.clock.peakHour)} · {pct(w.clock.nightOwl)} after 22:00 · {pct(w.clock.earlyBird)} before 08:00
      </p>
    </>
  )
}

/** The last card: everything at once, sized to screenshot. */
function Summary({ w, byId }: { w: Wrapped; byId: Map<string, Album> }) {
  const { client } = useApp()
  const facts: Array<[string, string]> = [
    [`${fmt(w.hours)} h`, 'listened'],
    [fmt(w.plays), 'plays'],
    [`${fmt(w.longestStreak)} d`, 'longest streak'],
    [fmt(w.newArtists.count), 'new artists'],
    clockLine(w.clock).slice(0, 2) as [string, string],
    [w.loopDay ? `${w.loopDay.count}×` : '–', 'most loops in a day'],
  ]
  const tops: Array<[string, string, string | undefined, string | undefined]> = [
    ['artist', w.topArtists[0]?.name ?? '–', undefined, w.topArtists[0]?.albumId],
    ['album', w.topAlbums[0]?.album ?? '–', w.topAlbums[0]?.artist, w.topAlbums[0]?.albumId],
    ['song', w.topSong?.track ?? '–', w.topSong?.artist, w.topSong?.albumId],
  ]
  const image = (): WrappedImage => ({
    year: w.year,
    facts,
    tops: tops.map(([label, title, by, albumId]) => ({ label, title, by, cover: client.coverArtUrl(albumId && byId.get(albumId)?.coverArt, coverPx(GRID_COVER)) })),
    five: w.topArtists.map((a) => ({ name: a.name, plays: fmt(a.plays) })),
    hours: w.clock.hours,
    peakHour: w.clock.peakHour,
    clockLine: clockLine(w.clock)[2],
  })
  return (
    <div className={s.summary}>
      <Big value={String(w.year)} unit="wrapped" />
      <dl className={s.facts}>
        {facts.map(([v, label]) => (
          <div key={label}>
            <dd>{v}</dd>
            <dt>{label}</dt>
          </div>
        ))}
      </dl>
      <dl className={s.tops}>
        {tops.map(([label, title, by, albumId]) => (
          <div key={label}>
            <Art albumId={albumId} byId={byId} small />
            <dt>top {label}</dt>
            <dd>
              <span className={s.title}>{title}</span>
              {by && <span className={s.faint}>{by}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <ol className={s.five} aria-label="top 5 artists">
        {w.topArtists.map((a) => (
          <li key={a.name}>
            <span className={s.title}>{a.name}</span>
            <span className={s.count}>{fmt(a.plays)}</span>
          </li>
        ))}
      </ol>
      <SaveImage year={w.year} image={image} />
    </div>
  )
}

/** Draws the summary to a PNG in the card's colours: shared on phones, downloaded elsewhere. */
function SaveImage({ year, image }: { year: number; image: () => WrappedImage }) {
  const { notify } = useApp()
  const [busy, setBusy] = useState(false)
  async function save(e: MouseEvent<HTMLButtonElement>) {
    const card = e.currentTarget.closest('article')!
    setBusy(true)
    try {
      await saveImage(await wrappedImage(image(), card), `wrapped-${year}.png`)
    } catch (err) {
      notify(`couldn’t save the image: ${(err as Error).message}`, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <p className={s.save}>
      <button className="btn" onClick={save} disabled={busy} aria-busy={busy}>
        {busy ? 'saving…' : 'save image'}
      </button>
    </p>
  )
}
