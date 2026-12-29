import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useApp } from '../AppContext'
import { AlbumStrip } from '../components/AlbumStrip'
import { Cover } from '../components/Cover'
import * as I from '../components/Icons'
import { useFindTrack, usePlayTrack } from '../components/RecentScrobbles'
import { rowOf, useMenu } from '../lib/useMenu'
import lib from '../components/Library.module.css'
import lf from '../components/Lastfm.module.css'
import { useCredits } from '../lib/credits'
import { cx, formatPlays, plural } from '../lib/format'
import type { HomeItem } from '../lib/home'
import { useLibrary } from '../lib/library'
import { albumFinder, artistFinder } from '../lib/normalise'
import { noted } from '../lib/queueOrigin'
import { href } from '../lib/router'
import { usePlayHistory } from '../lib/scrobbles'
import { loadSongs } from '../lib/songs'
import { topItems, type As, type Scrobble } from '../lib/stats'
import { beside, dayOf, lookBack, monthOf, playAgain, someMonth, whenOf, yearRows, type When } from '../lib/then'
import { usePlayer } from '../player/PlayerContext'
import s from './Then.module.css'

/** Songs in a queue made from a time. */
const QUEUE = 100
const SHORT = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const link = (w: When) => href('then', w.key)

/** Back then: any day, month, season or year of your history, and a queue that plays it again. */
export function ThenView({ at }: { at?: string }) {
  const { rows, error } = usePlayHistory()
  const [now] = useState(() => new Date())
  const asked = at ? whenOf(at) : undefined
  // Without a time: this month a year ago, or one that has something in it.
  // Chosen once: a play counted meanwhile doesn't send the page elsewhere.
  const chosen = useRef<When>(undefined)
  if (!asked && !chosen.current && rows?.length) {
    const year = monthOf(now.getFullYear() - 1, now.getMonth())
    chosen.current = rows.some((r) => r.uts >= year.from && r.uts < year.to) ? year : someMonth(rows, now)
  }
  const when = asked ?? chosen.current

  if (!rows?.length || !when)
    return (
      <section>
        <header className={lib.pageHead}>
          <h1 className={lib.pageTitle}>back then</h1>
        </header>
        {!rows ? (
          <p className={lf.faint}>{error ? `can’t load your history: ${error.message}` : 'loading…'}</p>
        ) : (
          <div className={lf.none}>
            <p>no plays to go back to yet. what you play from now on can be found again here, by day, month and year.</p>
            <p>played elsewhere before? bring it along, and go back as far as it goes.</p>
            <a className="btn btn-primary" href={href('bring')}>
              <I.Upload /> bring your history
            </a>
          </div>
        )}
      </section>
    )
  return <Then rows={rows} when={when} now={now} />
}

function Then({ rows, when, now }: { rows: Scrobble[]; when: When; now: Date }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  const { albums } = useLibrary()
  const [busy, setBusy] = useState(false)
  const as = useCredits(rows)
  const then = useMemo(() => lookBack(rows, when, now.getTime() / 1000), [rows, when.key, now])
  const before = useMemo(() => beside(when, -1, rows), [rows, when.key])
  const after = useMemo(() => beside(when, 1, rows), [rows, when.key])
  const elsewhere = useMemo(() => someMonth(rows, now, Math.random, when.key), [rows, now, when.key])
  const findAlbum = useMemo(() => albumFinder(albums ?? []), [albums])
  const findArtist = useMemo(() => artistFinder(albums ?? []), [albums])
  const counts = useMemo(() => (['artist', 'album', 'track'] as const).map((d) => topItems(then.rows, d, Infinity, as).length), [then, as])
  const strip = useMemo(
    () =>
      topItems(then.rows, 'album', 60, as).flatMap(({ artist, title, total }): HomeItem[] => {
        const album = findAlbum(artist, title)
        return album ? [{ album, note: formatPlays(total) ?? '' }] : []
      }),
    [then, findAlbum, as],
  )
  const seen = new Set<string>()
  const cards = strip.filter((i) => !seen.has(i.album.id) && seen.add(i.album.id)).slice(0, 20)
  const met = then.met.slice(0, 12)

  async function play(from: Parameters<typeof playAgain>[0], label: string, why: (plays: number) => string, inOrder = false) {
    setBusy(true)
    try {
      const list = playAgain(from, (await loadSongs(client)) ?? [], QUEUE, inOrder)
      if (!list.length) notify('none of these songs are in the library', 'error')
      else playSongs(list.map(({ song, plays }) => noted(song, { why: why(plays), label })))
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load the songs', 'error')
    }
    setBusy(false)
  }
  const isDay = when.grain === 'day'
  const again = () => play(then.rows, `from ${when.label}`, (n) => (isDay ? 'played that day' : `${plural(n, 'play')} back then`), isDay)
  const leftBehind = () => play(then.left.flatMap((l) => Array.from({ length: l.plays }, () => ({ ...l, uts: 0 }))), `left in ${when.label}`, (n) => `${plural(n, 'play')} back then, none since`)

  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <div>
          <p className="label">back then</p>
          <h1 className={lib.pageTitle}>{when.label}</h1>
          <p className={cx('dots', lib.pageSub)}>
            {then.rows.length ? (
              <>
                <span>{plural(then.rows.length, 'play')}</span>
                <span>{plural(counts[0]!, 'artist')}</span>
                <span>{plural(counts[1]!, 'album')}</span>
                <span>{plural(counts[2]!, 'song')}</span>
              </>
            ) : (
              'nothing played'
            )}
          </p>
        </div>
      </header>

      <div className={s.ways}>
        <button className="btn btn-primary" disabled={!then.rows.length || busy} onClick={() => void again()}>
          <I.Play /> {isDay ? 'play that day again' : 'play it again'}
        </button>
        <nav className={s.steps} aria-label="Other times">
          {([['earlier', before, I.Back], ['later', after, I.Forward]] as const).map(([name, w, Icon]) =>
            w ? (
              <a key={name} className="icon-button" href={link(w)} aria-label={`${name}: ${w.label}`} title={w.label}>
                <Icon />
              </a>
            ) : (
              <button key={name} className="icon-button" disabled aria-label={`nothing ${name}`}>
                <Icon />
              </button>
            ),
          )}
        </nav>
        {elsewhere && (
          <a className="btn" href={link(elsewhere)}>
            <I.Shuffle /> somewhere else
          </a>
        )}
        {around(when).map((w) => (
          <a key={w.key} className="btn" href={link(w)}>
            {w.label}
          </a>
        ))}
      </div>

      <Years rows={rows} when={when} now={now} />
      {(isDay || when.grain === 'month') && <Days rows={rows} when={when} />}

      {!then.rows.length ? (
        <p className={lf.faint}>
          nothing was played in {when.label}.{before && <> the last before it: <a className={s.link} href={link(before)}>{before.label}</a>.</>}
        </p>
      ) : (
        <>
          {cards.length > 0 && <AlbumStrip id="then-albums" label="albums" items={cards} eager={6} />}
          <div className={s.columns}>
            <Songs then={then.rows} as={as} findAlbum={findAlbum} isDay={isDay} />
            {(met.length > 0 || then.left.length > 0) && (
              <div className={s.side}>
                {met.length > 0 && (
                  <section aria-labelledby="then-met">
                    <h2 className="section-title" id="then-met">
                      new to you then
                    </h2>
                    <ul className={lf.list}>
                      {met.map((m) => {
                        const artist = findArtist(m.artist)
                        const body = (
                          <>
                            <Cover id={artist?.coverArt} size={40} className={cx(lf.art, lf.round)} />
                            <span className={lf.name}>
                              <span className={lf.title}>{m.artist}</span>
                              <span className={lf.sub}>{m.since > 1 ? `${plural(m.since, 'play')} since` : 'and never again'}</span>
                            </span>
                          </>
                        )
                        return (
                          <li key={m.artist} className={cx(lf.item, s.short, !artist && lf.missing)}>
                            {artist ? (
                              <a className={lf.itemMain} href={href('artist', artist.id)}>
                                {body}
                              </a>
                            ) : (
                              <div className={lf.itemMain} title="Not in the library">
                                {body}
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                )}
                {then.left.length > 0 && (
                  <section aria-labelledby="then-left">
                    <h2 className="section-title" id="then-left">
                      left there
                    </h2>
                    <p className={s.quiet}>
                      {plural(then.left.length, 'song')} you played more than once and never after: {then.left.slice(0, 3).map((l) => l.track).join(', ')}
                      {then.left.length > 3 && ' and more'}.
                    </p>
                    <button className="btn" disabled={busy} onClick={() => void leftBehind()}>
                      <I.Play /> hear them again
                    </button>
                  </section>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}

/** The time it is part of, or a year's seasons; the years are links in the grid. */
function around(w: When): When[] {
  const d = new Date(w.from * 1000)
  const [y, m] = [d.getFullYear(), d.getMonth()]
  if (w.grain === 'day') return [monthOf(y, m)]
  const season = (year: number, name: string) => whenOf(`${year}-${name}`)!
  if (w.grain === 'month') return [m < 2 ? season(y - 1, 'winter') : season(y, ['spring', 'summer', 'autumn', 'winter'][Math.floor((m - 2) / 3)]!)]
  if (w.grain === 'season') return []
  return ['spring', 'summer', 'autumn', 'winter'].map((n) => season(y, n)).filter((x) => x.from < Date.now() / 1000)
}

const level = (n: number, max: number) => (n ? Math.max(1, Math.ceil(Math.sqrt(n / max) * 4)) : 0)

/** Arrow keys between the links of a grid; one Tab stop for all of it. */
function useGridKeys() {
  const box = useRef<HTMLDivElement>(null)
  function onKeyDown(e: KeyboardEvent) {
    // As many as fit across, without the years' own column.
    const columns = getComputedStyle(box.current!).gridTemplateColumns.split(' ').length - (box.current!.querySelector('[data-year]') ? 1 : 0)
    const by = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns } as Record<string, number>)[e.key]
    if (!by || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const cells = [...box.current!.querySelectorAll<HTMLElement>('[data-cell]')]
    const from = cells.indexOf(document.activeElement as HTMLElement)
    if (from < 0) return
    e.preventDefault()
    // Over the ones without a play.
    for (let i = from + by; i >= 0 && i < cells.length; i += by) if (cells[i]!.tagName === 'A') return cells[i]!.focus()
  }
  return { ref: box, onKeyDown }
}

/** Every month there is, a year a row: the way around. */
function Years({ rows, when, now }: { rows: Scrobble[]; when: When; now: Date }) {
  const years = useMemo(() => yearRows(rows, now), [rows, now])
  const max = Math.max(1, ...years.flatMap((y) => y.months))
  const keys = useGridKeys()
  const cells = years.flatMap(({ year, months }) => months.map((n, m) => ({ n, w: monthOf(year, m) })))
  const inside = (w: When) => w.from < when.to && w.to > when.from
  const stop = (cells.find((c) => c.n && inside(c.w)) ?? cells.find((c) => c.n))?.w.key
  return (
    <div className={s.years} role="group" aria-label="Months, by plays. Arrow keys move between them." {...keys}>
      <span />
      {SHORT.map((m) => (
        <span key={m} className={s.month} aria-hidden>
          {m}
        </span>
      ))}
      {years.map(({ year, months }) => (
        <div key={year} className={s.row}>
          <a className={s.year} data-year href={href('then', String(year))} data-at={when.key === String(year) || undefined}>
            {year}
          </a>
          {months.map((n, m) => {
            const w = monthOf(year, m)
            const text = `${w.label} · ${plural(n, 'play')}`
            return n ? (
              <a key={m} data-cell data-level={level(n, max)} data-at={inside(w) || undefined} href={link(w)} title={text} aria-label={text} aria-current={when.key === w.key ? 'page' : undefined} tabIndex={w.key === stop ? 0 : -1} />
            ) : (
              <span key={m} data-cell data-level={0} data-at={inside(w) || undefined} />
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** A month's days, or those around a day, each a way in. */
function Days({ rows, when }: { rows: Scrobble[]; when: When }) {
  const keys = useGridKeys()
  const start = new Date(when.from * 1000)
  const [y, m] = [start.getFullYear(), start.getMonth()]
  const plays = useMemo(() => {
    const { from, to } = monthOf(y, m)
    const plays = Array<number>(new Date(y, m + 1, 0).getDate()).fill(0)
    for (const r of rows) if (r.uts >= from && r.uts < to) plays[new Date(r.uts * 1000).getDate() - 1]!++
    return plays
  }, [rows, y, m])
  const max = Math.max(1, ...plays)
  const on = when.grain === 'day' ? start.getDate() - 1 : -1
  const stop = plays[on] ? on : plays.findIndex(Boolean)
  return (
    <div className={s.days} role="group" aria-label="Days, by plays. Arrow keys move between them." {...keys}>
      {plays.map((n, i) => {
        const w = dayOf(y, m, i + 1)!
        const text = `${w.label} · ${plural(n, 'play')}`
        return n ? (
          <a key={i} data-cell data-level={level(n, max)} href={link(w)} data-at={i === on || undefined} aria-current={i === on ? 'page' : undefined} title={text} aria-label={text} tabIndex={i === stop ? 0 : -1}>
            {i + 1}
          </a>
        ) : (
          <span key={i} data-cell data-level={0} data-at={i === on || undefined}>
            {i + 1}
          </span>
        )
      })}
    </div>
  )
}

const FIRST = 12
/** The songs played most, or a day's as they came. */
function Songs({ then, as, findAlbum, isDay }: { then: Scrobble[]; as: As; findAlbum: ReturnType<typeof albumFinder<NonNullable<ReturnType<typeof useLibrary>['albums']>[number]>>; isDay: boolean }) {
  const playTrack = usePlayTrack()
  const findTrack = useFindTrack()
  const menu = useMenu((el) => {
    const t = items[rowOf(el)]
    return t && findAlbum(t.artist, t.album) ? { find: () => findTrack(t.artist, t.track) } : undefined
  })
  const [shown, setShown] = useState(FIRST)
  const items = useMemo(
    () =>
      isDay
        ? [...then].reverse().map((r) => {
            const { artist, track, album } = as(r, 'track')
            return { key: String(r.uts) + r.track, artist, track, album, side: new Date(r.uts * 1000).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }) }
          })
        : topItems(then, 'track', 100, as).map((t) => ({ key: t.name, artist: t.artist, track: t.title, album: t.album, side: formatPlays(t.total) ?? '' })),
    [then, isDay, as],
  )
  return (
    <section aria-labelledby="then-songs">
      <h2 className="section-title" id="then-songs">
        {isDay ? 'as it went' : 'played most'}
      </h2>
      <ol className={lf.list} {...menu}>
        {items.slice(0, shown).map((t, i) => {
          const album = findAlbum(t.artist, t.album)
          const body = (
            <>
              <Cover id={album?.coverArt} size={40} className={lf.art} />
              <span className={lf.name}>
                <span className={lf.title}>{t.track}</span>
                <span className={lf.sub}>{t.artist}</span>
              </span>
              <span className={s.aside}>{t.side}</span>
            </>
          )
          return (
            <li key={t.key + i} data-i={i} className={cx(lf.item, s.short, !album && lf.missing)}>
              {album ? (
                <button className={lf.itemMain} onClick={() => void playTrack(t.artist, t.track)} aria-label={`Play ${t.track} by ${t.artist}`}>
                  {body}
                </button>
              ) : (
                <div className={lf.itemMain} title="Not in the library">
                  {body}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {items.length > shown && (
        <button className="btn" onClick={() => setShown((n) => n + 40)}>
          show more
        </button>
      )}
    </section>
  )
}
