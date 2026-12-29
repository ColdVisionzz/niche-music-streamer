import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { usePlayHistory } from '../lib/scrobbles'
import { useAllSongs } from '../lib/songs'
import { songSeconds } from '../lib/playcounts'
import { useCredits } from '../lib/credits'
import { albumFinder, artistFinder } from '../lib/normalise'
import { href, navigate } from '../lib/router'
import { cx } from '../lib/format'
import {
  between,
  buildBuckets,
  calendarDays,
  dayText,
  formatChange,
  formatMinutes,
  granularityFor,
  listeningClock,
  periodStats,
  streaks,
  toSeries,
  topItems,
  yearBounds,
  type CalendarDay,
  type Dimension,
  type PeriodStats,
  type Scrobble,
  type TopItem,
  type Totals,
} from '../lib/stats'
import { Cover } from '../components/Cover'
import { RecentScrobbles, useFindTrack, usePlayTrack } from '../components/RecentScrobbles'
import { rowOf, useMenu } from '../lib/useMenu'
import { StackedChart } from '../components/StackedChart'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import s from '../components/Lastfm.module.css'

/** In days; 0 is all of it. */
const PERIODS = [7, 30, 90, 180, 365, 0] as const
/** "last 30 days", or "all time". */
const span = (s: PeriodStats) => (s.all ? 'all time' : `last ${s.days} days`)
const PERIOD_KEY = 'niche.lastfmPeriod' // the old tab's name, so the saved choice survives
const DIMS: Array<[Dimension, string]> = [
  ['artist', 'artists'],
  ['album', 'albums'],
  ['track', 'tracks'],
]
const fmt = (n: number) => n.toLocaleString()
const perDay = (n: number, days: number) => (n / days).toFixed(n / days >= 10 ? 0 : 1)

function savedPeriod(): number {
  try {
    const saved = localStorage.getItem(PERIOD_KEY)
    const n = saved === null ? 30 : Number(saved)
    return (PERIODS as readonly number[]).includes(n) ? n : 30
  } catch {
    return 30
  }
}

type Period = [days: number, pick: (n: number) => void]

/** The chosen window in days, remembered in this browser. */
function usePeriod(): Period {
  const [days, setDays] = useState(savedPeriod)
  function pick(n: number) {
    setDays(n)
    try {
      localStorage.setItem(PERIOD_KEY, String(n))
    } catch {
      /* storage blocked: the choice lasts this visit */
    }
  }
  return [days, pick]
}

const PeriodChoice = ({ period: [days, pick] }: { period: Period }) => <Choice label="period" options={PERIODS.map((n): [number, string] => [n, n ? `${n}d` : 'all'])} value={days} onChange={pick} />

/** The stats tab: the signed-in user's own play history. */
export function StatsView() {
  const history = usePlayHistory()
  const period = usePeriod()
  const problem = history.error && `can’t reach the server for new plays: ${history.error.message}${history.rows ? '. showing the ones saved here.' : ''}`
  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <h1 className={lib.pageTitle}>stats</h1>
        <div className={s.headSide}>
          {!!history.rows?.length && <PeriodChoice period={period} />}
          {history.rows?.length ? (
            <>
              <a className="btn" href={href('then')}>
                back then
              </a>
              <a className="btn" href={href('wrapped')}>
                wrapped
              </a>
            </>
          ) : null}
        </div>
      </header>
      {problem && (
        <p className={s.problem}>
          {problem}{' '}
          <button className="link-button" onClick={history.reload}>
            try again
          </button>
        </p>
      )}
      {history.rows?.length ? (
        <>
          <Stats rows={history.rows} period={period} />
          <p className={s.bring}>
            played elsewhere before? <a href={href('bring')}>bring your history</a> from spotify, last.fm or listenbrainz.
          </p>
        </>
      ) : history.rows ? (
        <div className={s.none}>
          <p>no plays yet. what you play is counted here: top lists, a listening clock, the year day by day.</p>
          <p>played elsewhere before? bring it along, and the stats, mixes and radio know you from the start.</p>
          <a className="btn btn-primary" href={href('bring')}>
            <I.Upload /> bring your history
          </a>
        </div>
      ) : (
        !problem && <p className={s.faint}>loading…</p>
      )}
    </section>
  )
}

/**
 * Everything about one history: summary, top lists, clock, the year's calendar, chart and the latest
 * plays (one gap between sections; each is a label, a controls row and a body). The stats page
 * puts the period in its header; without one (the admin tab) it leads the sections.
 */
export function Stats({ rows, period }: { rows: Scrobble[]; period?: Period }) {
  const own = usePeriod()
  const [days, pick] = period ?? own
  const as = useCredits(rows)
  const stats = useMemo(() => periodStats(rows, days, Date.now() / 1000, as), [rows, days, as])

  return (
    <div className={s.stack}>
      {!period && (
        <div className={s.controls}>
          <PeriodChoice period={own} />
        </div>
      )}
      {!stats.rows.length && rows.length > 0 && (
        <p className={s.faint}>
          nothing played in the {span(stats)}.{' '}
          <button className={cx('link-button', s.see)} onClick={() => pick(0)}>
            see all time
          </button>
        </p>
      )}
      {(stats.rows.length > 0 || !rows.length) && (
        <>
          <Summary stats={stats} />
          <TopLists stats={stats} />
        </>
      )}
      <Clock rows={rows} stats={stats} />
      <Year rows={rows} />
      <OverTime rows={rows} stats={stats} />
      <RecentScrobbles rows={rows} />
    </div>
  )
}

const CELLS: Array<[keyof Totals, string]> = [
  ['scrobbles', 'plays'],
  ['perDay', 'per day'],
  ['artists', 'artists'],
  ['albums', 'albums'],
  ['tracks', 'tracks'],
]

function Summary({ stats }: { stats: PeriodStats }) {
  return (
    <section aria-labelledby="summary-head">
      <h2 className="section-title" id="summary-head">
        summary · {span(stats)}
      </h2>
      <dl className={s.summary}>
        {CELLS.map(([k, label]) => (
          <div key={k} className={s.cell}>
            <dt>{label}</dt>
            <dd className={s.big}>{k === 'perDay' ? perDay(stats.now.scrobbles, stats.days) : fmt(stats.now[k])}</dd>
            <dd className={s.delta}>{formatChange(stats.delta[k]) && `${formatChange(stats.delta[k])} vs prev ${stats.days}d`}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function TopLists({ stats }: { stats: PeriodStats }) {
  const [tab, setTab] = useState<Dimension>('artist')
  return (
    <section className={s.tops} aria-labelledby="top-head">
      <h2 className="section-title" id="top-head">
        top · {span(stats)}
      </h2>
      <div className={cx(s.controls, s.tabs)}>
        <Choice label="show" options={DIMS} value={tab} onChange={setTab} />
      </div>
      <div className={s.columns}>
        {DIMS.map(([d, label]) => (
          <TopList key={d} dim={d} label={label} stats={stats} active={tab === d} />
        ))}
      </div>
    </section>
  )
}

function TopList({ dim, label, stats, active }: { dim: Dimension; label: string; stats: PeriodStats; active: boolean }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  const { albums } = useLibrary()
  const playTrack = usePlayTrack()
  const findTrack = useFindTrack()
  const [more, setMore] = useState(false)
  const items = useMemo(() => topItems(stats.rows, dim, 50, stats.as), [stats, dim])
  const findAlbum = useMemo(() => albumFinder(albums ?? []), [albums])
  const findArtist = useMemo(() => artistFinder(albums ?? []), [albums])
  const shown = items.slice(0, more ? 50 : 10)
  const top = items[0]?.total ?? 0
  const menu = useMenu((el) => {
    const item = dim === 'artist' ? undefined : shown[rowOf(el)]
    const album = item && findAlbum(item.artist, dim === 'album' ? item.title : item.album)
    if (!item || !album) return
    return dim === 'album' ? { album } : { find: () => findTrack(item.artist, item.title) }
  })

  async function playAlbum(id: string) {
    try {
      playSongs((await client.getAlbum(id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load the album', 'error')
    }
  }

  function row(item: TopItem, rank: number) {
    const album = dim === 'artist' ? undefined : findAlbum(item.artist, dim === 'album' ? item.title : item.album)
    const artist = dim === 'artist' ? findArtist(item.artist) : undefined
    const cover = album?.coverArt ?? artist?.coverArt
    const known = dim === 'artist' ? !!artist : !!album
    const body = (
      <>
        <span className={s.rank}>{rank}</span>
        <Cover id={cover} size={40} className={cx(s.art, dim === 'artist' && s.round)} />
        <span className={s.name}>
          <span className={s.title}>{item.title}</span>
          {dim !== 'artist' && <span className={s.sub}>{item.artist}</span>}
          {/* Its plays against the top item's. */}
          <span className={s.bar} style={{ '--w': `${Math.round((item.total / (top || 1)) * 100)}%` } as CSSProperties} aria-hidden />
        </span>
        <span className={s.count}>
          {fmt(item.total)}
          <span className={s.sub}>{perDay(item.total, stats.days)}/day</span>
        </span>
      </>
    )
    return (
      <li key={item.name} data-i={rank - 1} className={cx(s.item, !known && s.missing)}>
        {!known ? (
          <>
            <div className={s.itemMain} title="Not in the library">
              {body}
            </div>
            {/* Holds the play button's place, so the counts line up down the column. */}
            {dim === 'album' && <span className={s.slot} aria-hidden />}
          </>
        ) : dim === 'artist' ? (
          <a className={s.itemMain} href={href('artist', artist!.id)}>
            {body}
          </a>
        ) : dim === 'album' ? (
          <>
            <a className={s.itemMain} href={href('album', album!.id)}>
              {body}
            </a>
            <button className="icon-button" aria-label={`Play ${item.title}`} onClick={() => playAlbum(album!.id)}>
              <I.Play />
            </button>
          </>
        ) : (
          <button className={s.itemMain} onClick={() => playTrack(item.artist, item.title)} aria-label={`Play ${item.title} by ${item.artist}`}>
            {body}
          </button>
        )}
      </li>
    )
  }

  return (
    <div className={cx(s.column, active && s.activeColumn)}>
      <h3 className={s.columnHead}>{label}</h3>
      {!items.length && <p className={s.faint}>no plays in this period.</p>}
      <ol className={s.list} {...menu}>{shown.map((item, i) => row(item, i + 1))}</ol>
      {items.length > 10 && (
        <button className={cx('btn', s.more)} aria-expanded={more} onClick={() => setMore((m) => !m)}>
          {more ? 'show less' : 'show more'}
        </button>
      )}
    </div>
  )
}

function OverTime({ rows, stats }: { rows: Scrobble[]; stats: PeriodStats }) {
  const [dim, setDim] = useState<Dimension>('artist')
  const [n, setN] = useState(5)
  const [every, setAll] = useState(false)
  const all = every || stats.all
  const chart = useMemo(() => {
    const source = all ? rows : stats.rows
    const g = granularityFor(all || stats.all ? null : stats.days)
    const top = topItems(source, dim, n, stats.as)
    const keep = top.map((t) => t.name)
    const { starts, series } = toSeries(buildBuckets(source, dim, g, keep, stats.as), g, keep, all ? { to: stats.to } : { from: stats.from, to: stats.to })
    return { g, starts, series: series.map((x, i) => ({ ...x, label: top[i]!.title })) }
  }, [rows, stats, dim, n, all])
  const noun = DIMS.find(([d]) => d === dim)![1]
  return (
    <section aria-labelledby="time-head">
      <h2 className="section-title" id="time-head">
        over time
      </h2>
      <div className={s.controls}>
        <Choice label="show" options={DIMS} value={dim} onChange={setDim} />
        <Choice
          label="top"
          options={[
            [5, '5'],
            [10, '10'],
          ]}
          value={n}
          onChange={setN}
        />
        {!stats.all && (
          <Choice
            label="range"
            options={[
              [false, `${stats.days}d`],
              [true, 'all'],
            ]}
            value={all}
            onChange={setAll}
          />
        )}
        <span className={s.faint}>per {chart.g}</span>
      </div>
      {chart.series.length && chart.starts.length ? (
        <StackedChart starts={chart.starts} series={chart.series} granularity={chart.g} title={`Top ${chart.series.length} ${noun} per ${chart.g}`} />
      ) : (
        <p className={s.faint}>no plays to chart.</p>
      )}
    </section>
  )
}

function Choice<T extends string | number | boolean>({ label, options, value, onChange }: { label: string; options: Array<[T, string]>; value: T; onChange: (v: T) => void }) {
  return (
    <div className={s.choice}>
      <span className={s.faint}>{label}</span>
      <div className={lib.segmented} role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={String(v)} aria-pressed={value === v} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const PARTS: Array<[string, number]> = [
  ['night', 0],
  ['morning', 6],
  ['afternoon', 12],
  ['evening', 18],
]
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`
const level = (c: number, max: number) => (c ? Math.max(1, Math.round((c / max) * 4)) : 0)
const pct = (n: number, total: number) => `${Math.round((n / (total || 1)) * 100)} %`
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
type ClockView = 'week' | 'day' | 'year'
type ClockRange = 'period' | 'all' | number

/**
 * When you listen, in local time, for its own range: the page period, a
 * calendar year or all time. Three faces: weekday × hour, a 24-hour dial, and month × hour.
 * Intensity is glyph-like density (░▒▓█ as dither patterns) or bar length, never a faded
 * accent, so every mark keeps the theme's contrast.
 */
function Clock({ rows, stats }: { rows: Scrobble[]; stats: PeriodStats }) {
  const [view, setView] = useState<ClockView>('week')
  const [chosen, setRange] = useState<ClockRange>('period')
  // The page's own period is all of it: one button, not two.
  const range = chosen === 'period' && stats.all ? 'all' : chosen
  const [at, setAt] = useState<string>()
  // Rows are newest first.
  const years = useMemo(() => {
    if (!rows.length) return []
    const last = new Date(rows[0]!.uts * 1000).getFullYear()
    const first = new Date(rows.at(-1)!.uts * 1000).getFullYear()
    return Array.from({ length: last - first + 1 }, (_, i) => last - i)
  }, [rows])
  const shown = useMemo(() => (range === 'period' ? stats.rows : range === 'all' ? rows : between(rows, ...yearBounds(range))), [rows, stats.rows, range])
  const clock = useMemo(() => listeningClock(shown), [shown])
  // Month × hour needs months to compare: not for a short period.
  const long = range !== 'period' || stats.days >= 180
  const face = view === 'year' && !long ? 'week' : view
  const label = range === 'period' ? span(stats) : range === 'all' ? 'all time' : String(range)

  const hours = clock.week[0]!.map((_, h) => sum(clock.week.map((d) => d[h]!)))
  const days = clock.week.map(sum)
  const total = sum(days)
  let peak = [0, 0]
  for (const [i, d] of clock.week.entries()) for (const [h, c] of d.entries()) if (c > clock.week[peak[0]!]![peak[1]!]!) peak = [i, h]
  const busiest = days.indexOf(Math.max(...days))
  const peakHour = hours.indexOf(Math.max(...hours))

  return (
    <section aria-labelledby="clock-head">
      <h2 className="section-title" id="clock-head">
        listening clock · {label}
      </h2>
      <div className={s.controls}>
        <Choice
          label="clock"
          options={(
            [
              ['week', 'week'],
              ['day', '24h'],
              ['year', 'year'],
            ] as Array<[ClockView, string]>
          ).filter(([v]) => v !== 'year' || long)}
          value={face}
          onChange={(v) => (setView(v), setAt(undefined))}
        />
        <Choice label="range" options={[...(stats.all ? [] : [['period', `${stats.days}d`] as [ClockRange, string]]), ...years.map((y): [number, string] => [y, String(y)]), ['all', 'all']]} value={range} onChange={(v) => (setRange(v), setAt(undefined))} />
      </div>
      {!total ? (
        <p className={s.faint}>no plays in this range.</p>
      ) : (
        <div>
          <dl className={s.facts}>
            <div>
              <dt>peak</dt>
              <dd>
                {DAYS[peak[0]!]} {hh(peak[1]!)}
              </dd>
            </div>
            <div>
              <dt>busiest day</dt>
              <dd>{DAYS[busiest]}</dd>
            </div>
            <div>
              <dt>busiest hour</dt>
              <dd>{hh(peakHour)}</dd>
            </div>
            {PARTS.map(([name, from]) => (
              <div key={name}>
                <dt>
                  {name} <span className={s.faint}>{String(from).padStart(2, '0')}–{String(from + 6).padStart(2, '0')}</span>
                </dt>
                <dd>{pct(sum(hours.slice(from, from + 6)), total)}</dd>
              </div>
            ))}
          </dl>
          <p className={s.readout} aria-hidden>
            {at ?? 'hover or tap a cell'}
          </p>
          {face === 'day' ? (
            <Dial hours={hours} peak={peakHour} label={label} onAt={setAt} />
          ) : (
            <Heat grid={face === 'week' ? clock.week : clock.year} rowNames={face === 'week' ? DAYS : MONTHS} caption={`Plays by ${face === 'week' ? 'weekday' : 'month'} and hour, ${label}`} onAt={setAt} />
          )}
        </div>
      )}
    </section>
  )
}

function Heat({ grid, rowNames, caption, onAt }: { grid: number[][]; rowNames: string[]; caption: string; onAt: (s: string) => void }) {
  const max = Math.max(1, ...grid.flat())
  return (
    <table className={s.heat}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <td />
          {grid[0]!.map((_, h) => (
            <th key={h} scope="col" aria-label={hh(h)}>
              {h % 3 === 0 ? String(h).padStart(2, '0') : ''}
            </th>
          ))}
          <th scope="col" className={s.heatTotal}>
            Σ
          </th>
        </tr>
      </thead>
      <tbody>
        {grid.map((hours, r) => {
          const text = (h: number) => `${rowNames[r]} ${hh(h)} · ${fmt(hours[h]!)}`
          return (
            <tr key={r}>
              <th scope="row">{rowNames[r]}</th>
              {hours.map((c, h) => (
                <td key={h} data-level={level(c, max)} title={text(h)} aria-label={fmt(c)} onPointerEnter={() => onAt(text(h))} onClick={() => onAt(text(h))} />
              ))}
              <td className={s.heatTotal}>{fmt(sum(hours))}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

const R0 = 62
const R1 = 150
const C = 180

/** A 24-hour dial: midnight at the top, one bar per hour, its length the count. */
function Dial({ hours, peak, label, onAt }: { hours: number[]; peak: number; label: string; onAt: (s: string) => void }) {
  const max = Math.max(1, ...hours)
  const total = sum(hours)
  const point = (r: number, a: number) => `${(C + r * Math.sin(a)).toFixed(2)} ${(C - r * Math.cos(a)).toFixed(2)}`
  const wedge = (h: number, r: number) => {
    const a0 = ((h + 0.06) / 24) * 2 * Math.PI
    const a1 = ((h + 0.94) / 24) * 2 * Math.PI
    return `M${point(R0, a0)} L${point(r, a0)} A${r} ${r} 0 0 1 ${point(r, a1)} L${point(R0, a1)} A${R0} ${R0} 0 0 0 ${point(R0, a0)}Z`
  }
  return (
    <div className={s.dialBox}>
      <svg viewBox={`0 0 ${2 * C} ${2 * C}`} className={s.dial} role="img" aria-label={`Plays by hour, ${label}. Busiest hour ${hh(peak)}.`}>
        {hours.map((c, h) => {
          const text = `${hh(h)} · ${fmt(c)} · ${pct(c, total)}`
          return (
            <g key={h} onPointerEnter={() => onAt(text)} onClick={() => onAt(text)}>
              <title>{text}</title>
              <path d={wedge(h, R1)} className={s.dialTrack} />
              {c > 0 && <path d={wedge(h, R0 + Math.max(2, ((R1 - R0) * c) / max))} className={h === peak ? s.dialPeak : s.dialBar} />}
            </g>
          )
        })}
        {hours.map((_, h) =>
          h % 3 === 0 ? (
            <text key={h} x={C + (R1 + 16) * Math.sin((h / 24) * 2 * Math.PI)} y={C - (R1 + 16) * Math.cos((h / 24) * 2 * Math.PI)} className={h % 6 === 0 ? s.dialHour : s.dialMinor}>
              {String(h).padStart(2, '0')}
            </text>
          ) : null,
        )}
        <text x={C} y={C - 4} className={s.dialPeakText}>
          {hh(peak)}
        </text>
        <text x={C} y={C + 18} className={s.dialMinor}>
          busiest hour
        </text>
      </svg>
      {/* A table ignores width, so the clipped box is a wrapper; the table alone widened the page. */}
      <div className="sr-only">
        <table>
          <caption>Plays by hour, {label}</caption>
          <tbody>
            {hours.map((c, h) => (
              <tr key={h}>
                <th scope="row">{hh(h)}</th>
                <td>{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const CELL = 11
const STEP = CELL + 2
const LEFT = 30
const TOP = 18
const dayCount = (n: number) => `${fmt(n)} ${n === 1 ? 'day' : 'days'}`

/**
 * A year of listening: the last 53 weeks, one cell per day, shaded by the
 * quartiles of your own played days' minutes. Always the last 53 weeks, whatever the period.
 * On phones it scrolls sideways inside its box, starting at today.
 */
function Year({ rows }: { rows: Scrobble[] }) {
  const { songs } = useAllSongs()
  const secondsOf = useMemo(() => songSeconds(songs ?? []), [songs])
  const cal = useMemo(() => calendarDays(rows, Date.now() / 1000, secondsOf), [rows, secondsOf])
  const streak = useMemo(() => streaks(cal.days), [cal])
  const [at, setAt] = useState<number>()
  // The readout is read out when arrow keys move it, not as a pointer crosses the days.
  const [keyed, setKeyed] = useState(false)
  const mouse = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (box.current) box.current.scrollLeft = box.current.scrollWidth
  }, [])

  const day = at === undefined ? undefined : cal.days[at]
  const played = cal.days.filter((d) => d.plays)
  const months: Array<{ week: number; month: number }> = []
  for (const [w, week] of cal.weeks.entries()) {
    const month = Number(week[0]!.date.slice(5, 7)) - 1
    // A label needs two columns: the last week can't start one, and a partial first month would collide.
    if (months.at(-1)?.month !== month && w < 52) months.push({ week: w, month })
  }
  if (months[1] && months[1].week - months[0]!.week < 3) months.shift()
  const head = (
    <h2 className="section-title" id="year-head">
      a year of listening · last 53 weeks, any period
    </h2>
  )
  if (!played.length)
    return (
      <section aria-labelledby="year-head">
        {head}
        <p className={s.faint}>no plays in the last 53 weeks.</p>
      </section>
    )
  const byMonth = new Map<string, CalendarDay[]>()
  for (const d of cal.days) byMonth.set(d.date.slice(0, 7), [...(byMonth.get(d.date.slice(0, 7)) ?? []), d])

  // The SVG is drawn at 1:1, so the pointer maps straight to a cell; the gaps belong to a cell too.
  function point(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - r.left - LEFT + 1
    const y = e.clientY - r.top - TOP + 1
    const i = Math.floor(x / STEP) * 7 + Math.floor(y / STEP)
    if (x >= 0 && y >= 0 && y < 7 * STEP && cal.days[i]) setAt(i)
    setKeyed(false)
  }
  const open = (i: number) => cal.days[i]!.plays && navigate('/then/' + cal.days[i]!.date)
  function key(e: KeyboardEvent) {
    if (e.key === 'Enter' && at !== undefined) return open(at)
    const by = ({ ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 } as Record<string, number>)[e.key]
    const last = cal.days.length - 1
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? last : by === undefined ? undefined : Math.min(last, Math.max(0, (at ?? last) + by))
    if (next === undefined) return
    e.preventDefault()
    setAt(next)
    setKeyed(true)
  }

  return (
    <section aria-labelledby="year-head">
      {head}
      <div className={s.year}>
        <dl className={s.facts}>
          <div>
            <dt>current streak</dt>
            <dd>{dayCount(streak.current)}</dd>
          </div>
          <div>
            <dt>longest streak</dt>
            <dd>{dayCount(streak.longest)}</dd>
          </div>
          <div>
            <dt>days played</dt>
            <dd>
              {fmt(played.length)} <span className={s.faint}>/ {fmt(cal.days.length)}</span>
            </dd>
          </div>
          <div>
            <dt>listened</dt>
            <dd>{formatMinutes(sum(played.map((d) => d.minutes)))}</dd>
          </div>
        </dl>
        <p className={s.readout} aria-live={keyed ? 'polite' : 'off'}>
          {day ? dayText(day) : 'hover or tap a day'}
          {!!day?.plays && (
            <>
              {' '}
              <a className={s.see} href={href('then', day.date)}>
                look back
              </a>
            </>
          )}
        </p>
        <div className={s.yearBox} ref={box}>
            <svg
              width={LEFT + 53 * STEP - 2}
              height={TOP + 7 * STEP - 2}
              className={s.yearSvg}
              tabIndex={0}
              role="group"
              aria-label="Minutes listened per day, last 53 weeks. Arrow keys move between days, Enter opens one."
              onPointerMove={point}
              onPointerDown={(e) => {
                mouse.current = e.pointerType === 'mouse'
                point(e)
              }}
              // A finger chooses the day; the readout has the way there.
              onClick={() => mouse.current && at !== undefined && open(at)}
              onPointerLeave={(e) => e.pointerType === 'mouse' && setAt(undefined)}
              onFocus={() => at === undefined && setAt(cal.days.length - 1)}
              onKeyDown={key}
            >
              {months.map(({ week, month }) => (
                <text key={week} x={LEFT + week * STEP} y={10} className={s.tick}>
                  {MONTHS[month]}
                </text>
              ))}
              {[0, 2, 4].map((d) => (
                <text key={d} x={0} y={TOP + d * STEP + CELL - 2} className={s.tick}>
                  {DAYS[d]}
                </text>
              ))}
              {cal.days.map((d, i) => (
                <rect key={d.date} x={LEFT + Math.floor(i / 7) * STEP} y={TOP + d.weekday * STEP} width={CELL} height={CELL} rx={2} data-level={d.level}>
                  <title>{dayText(d)}</title>
                </rect>
              ))}
              {at !== undefined && <rect x={LEFT + Math.floor(at / 7) * STEP - 1} y={TOP + (at % 7) * STEP - 1} width={CELL + 2} height={CELL + 2} rx={3} className={s.yearAt} />}
            </svg>
          </div>
          <p className={s.yearLegend} aria-hidden>
            less
            {[0, 1, 2, 3, 4].map((l) => (
              <i key={l} data-level={l} />
            ))}
            more
          </p>
      </div>
      <div className="sr-only">
        <table>
          <caption>Listening per month, last 53 weeks</caption>
          <thead>
            <tr>
              <th scope="col">month</th>
              <th scope="col">days played</th>
              <th scope="col">listened</th>
              <th scope="col">plays</th>
            </tr>
          </thead>
          <tbody>
            {[...byMonth].map(([month, ds]) => (
              <tr key={month}>
                <th scope="row">{month}</th>
                <td>{ds.filter((d) => d.plays).length}</td>
                <td>{formatMinutes(sum(ds.map((d) => d.minutes)))}</td>
                <td>{sum(ds.map((d) => d.plays))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
