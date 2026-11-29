import { useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { useScrobbleHistory } from '../lib/scrobbles'
import { albumFinder, artistFinder } from '../lib/normalise'
import { href } from '../lib/router'
import { cx, timeAgo } from '../lib/format'
import {
  between,
  buildBuckets,
  formatChange,
  granularityFor,
  listeningClock,
  periodStats,
  textBar,
  toSeries,
  topItems,
  yearBounds,
  type Dimension,
  type PeriodStats,
  type Scrobble,
  type TopItem,
  type Totals,
} from '../lib/stats'
import { Cover } from '../components/Cover'
import { RecentScrobbles, usePlayTrack } from '../components/RecentScrobbles'
import { StackedChart } from '../components/StackedChart'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import s from '../components/Lastfm.module.css'

const PERIODS = [7, 30, 90, 180, 365] as const
const PERIOD_KEY = 'niche.lastfmPeriod'
const DIMS: Array<[Dimension, string]> = [
  ['artist', 'artists'],
  ['album', 'albums'],
  ['track', 'tracks'],
]
const fmt = (n: number) => n.toLocaleString()
const perDay = (n: number, days: number) => (n / days).toFixed(n / days >= 10 ? 0 : 1)
const day = (uts: number) => new Date(uts * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

function savedPeriod(): number {
  try {
    const n = Number(localStorage.getItem(PERIOD_KEY))
    return (PERIODS as readonly number[]).includes(n) ? n : 30
  } catch {
    return 30
  }
}

/** The Last.fm tab: the owner's history for a period, from the sidecar's store. */
export function LastfmView() {
  const history = useScrobbleHistory()
  const [days, setDays] = useState(savedPeriod)
  const st = history.cache?.state
  const user = history.cache?.user
  const rows = history.rows
  const stats = useMemo(() => rows && periodStats(rows, days, Date.now() / 1000), [rows, days])
  // A window that starts before the oldest stored scrobble, while the backfill runs, is partial.
  const partial = !!st && !st.complete && !!stats && st.oldestUts > stats.from

  function pick(n: number) {
    setDays(n)
    try {
      localStorage.setItem(PERIOD_KEY, String(n))
    } catch {
      /* storage blocked: the choice lasts this visit */
    }
  }

  const problem =
    history.configured === false
      ? 'Last.fm is not configured on the server (LASTFM_APIKEY, LASTFM_USER), so there is no history to show.'
      : history.error
        ? `Can’t reach the server for new scrobbles: ${history.error.message}${rows ? ' Showing the cached history.' : ''}`
        : st?.error
          ? `Last.fm is not reachable right now (${st.error}).${rows?.length ? ' Showing what is stored.' : ''}`
          : undefined

  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <h1 className={lib.pageTitle}>
          last.fm
          {user && (
            <>
              <span className={s.faint}> · </span>
              <a href={`https://www.last.fm/user/${encodeURIComponent(user)}`} target="_blank" rel="noreferrer" className={s.user}>
                {user}
              </a>
            </>
          )}
        </h1>
        <div className={s.headSide}>
          {st?.syncedAt && <span className={s.faint}>synced {timeAgo(Date.parse(st.syncedAt) / 1000)}</span>}
          <button className="link-button" onClick={history.sync} disabled={history.loading}>
            {history.loading ? '[ syncing… ]' : '[ sync ]'}
          </button>
        </div>
      </header>

      {problem && <p className={s.problem}>{problem}</p>}
      {st && !st.complete && (
        <p className={s.progress} role="status">
          backfilling… {fmt(st.total)} scrobbles{st.oldestUts ? `, back to ${day(st.oldestUts)}` : ''}
        </p>
      )}

      <div className={lib.segmented} role="group" aria-label="Period">
        {PERIODS.map((n) => (
          <button key={n} aria-pressed={days === n} onClick={() => pick(n)}>
            {n}d
          </button>
        ))}
      </div>

      {!rows && !problem && <p className={s.faint}>Loading…</p>}
      {stats && (
        <>
          <Summary stats={stats} partial={partial} />
          <Clock rows={rows!} stats={stats} />
          <TopLists stats={stats} />
          <OverTime rows={rows!} stats={stats} />
        </>
      )}
      <RecentScrobbles />
    </section>
  )
}

const CELLS: Array<[keyof Totals, string]> = [
  ['scrobbles', 'scrobbles'],
  ['perDay', 'per day'],
  ['artists', 'artists'],
  ['albums', 'albums'],
  ['tracks', 'tracks'],
]

function Summary({ stats, partial }: { stats: PeriodStats; partial: boolean }) {
  return (
    <dl className={s.summary}>
      {CELLS.map(([k, label]) => (
        <div key={k} className={s.cell}>
          <dt>{label}</dt>
          <dd className={s.big}>{k === 'perDay' ? perDay(stats.now.scrobbles, stats.days) : fmt(stats.now[k])}</dd>
          <dd className={s.delta}>{partial ? 'partial' : formatChange(stats.delta[k]) && `${formatChange(stats.delta[k])} vs previous ${stats.days}d`}</dd>
        </div>
      ))}
    </dl>
  )
}

function TopLists({ stats }: { stats: PeriodStats }) {
  const [tab, setTab] = useState<Dimension>('artist')
  return (
    <section aria-labelledby="top-head">
      <h2 className={lib.sectionLabel} id="top-head">
        top · last {stats.days} days
      </h2>
      <div className={cx(lib.segmented, s.tabs)} role="group" aria-label="Top list">
        {DIMS.map(([d, label]) => (
          <button key={d} aria-pressed={tab === d} onClick={() => setTab(d)}>
            {label}
          </button>
        ))}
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
  const [more, setMore] = useState(false)
  const items = useMemo(() => topItems(stats.rows, dim, 50), [stats.rows, dim])
  const findAlbum = useMemo(() => albumFinder(albums ?? []), [albums])
  const findArtist = useMemo(() => artistFinder(albums ?? []), [albums])
  const shown = items.slice(0, more ? 50 : 10)
  const top = items[0]?.total ?? 0

  async function playAlbum(id: string) {
    try {
      playSongs((await client.getAlbum(id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load the album', 'error')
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
        <Cover id={cover} size={40} className={s.art} />
        <span className={s.name}>
          <span className={s.title}>{item.title}</span>
          {dim !== 'artist' && <span className={s.sub}>{item.artist}</span>}
          <span className={s.bar} aria-hidden>
            {textBar(item.total, top, 12)}
          </span>
        </span>
        <span className={s.count}>
          {fmt(item.total)}
          <span className={s.sub}>{perDay(item.total, stats.days)}/day</span>
        </span>
      </>
    )
    return (
      <li key={item.name} className={cx(s.item, !known && s.missing)}>
        {!known ? (
          <div className={s.itemMain} title="Not in the library">
            {body}
          </div>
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
      {!items.length && <p className={s.faint}>No scrobbles in this period.</p>}
      <ol className={s.list}>{shown.map((item, i) => row(item, i + 1))}</ol>
      {items.length > 10 && (
        <button className="link-button" onClick={() => setMore((m) => !m)}>
          {more ? '[ less ]' : '[ more ]'}
        </button>
      )}
    </div>
  )
}

function OverTime({ rows, stats }: { rows: Scrobble[]; stats: PeriodStats }) {
  const [dim, setDim] = useState<Dimension>('artist')
  const [n, setN] = useState(5)
  const [all, setAll] = useState(false)
  const chart = useMemo(() => {
    const source = all ? rows : stats.rows
    const g = granularityFor(all ? null : stats.days)
    const top = topItems(source, dim, n)
    const keep = top.map((t) => t.name)
    const { starts, series } = toSeries(buildBuckets(source, dim, g, keep), g, keep, all ? { to: stats.to } : { from: stats.from, to: stats.to })
    return { g, starts, series: series.map((x, i) => ({ ...x, label: top[i]!.title })) }
  }, [rows, stats, dim, n, all])
  const noun = DIMS.find(([d]) => d === dim)![1]
  return (
    <section aria-labelledby="time-head">
      <h2 className={lib.sectionLabel} id="time-head">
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
        <Choice
          label="range"
          options={[
            [false, `${stats.days}d`],
            [true, 'all'],
          ]}
          value={all}
          onChange={setAll}
        />
        <span className={s.faint}>per {chart.g}</span>
      </div>
      {chart.series.length && chart.starts.length ? (
        <StackedChart starts={chart.starts} series={chart.series} granularity={chart.g} title={`Top ${chart.series.length} ${noun} per ${chart.g}`} />
      ) : (
        <p className={s.faint}>No scrobbles to chart.</p>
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
  const [range, setRange] = useState<ClockRange>('period')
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
  const label = range === 'period' ? `last ${stats.days} days` : range === 'all' ? 'all time' : String(range)

  const hours = clock.week[0]!.map((_, h) => sum(clock.week.map((d) => d[h]!)))
  const days = clock.week.map(sum)
  const total = sum(days)
  let peak = [0, 0]
  for (const [i, d] of clock.week.entries()) for (const [h, c] of d.entries()) if (c > clock.week[peak[0]!]![peak[1]!]!) peak = [i, h]
  const busiest = days.indexOf(Math.max(...days))
  const peakHour = hours.indexOf(Math.max(...hours))

  return (
    <section aria-labelledby="clock-head">
      <h2 className={lib.sectionLabel} id="clock-head">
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
        <Choice label="range" options={[['period', `${stats.days}d`], ...years.map((y): [number, string] => [y, String(y)]), ['all', 'all']]} value={range} onChange={(v) => (setRange(v), setAt(undefined))} />
      </div>
      {!total ? (
        <p className={s.faint}>No scrobbles in this range.</p>
      ) : (
        <>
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
            <Heat grid={face === 'week' ? clock.week : clock.year} rowNames={face === 'week' ? DAYS : MONTHS} caption={`Scrobbles by ${face === 'week' ? 'weekday' : 'month'} and hour, ${label}`} onAt={setAt} />
          )}
        </>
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
      <svg viewBox={`0 0 ${2 * C} ${2 * C}`} className={s.dial} role="img" aria-label={`Scrobbles by hour, ${label}. Busiest hour ${hh(peak)}.`}>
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
      <table className="sr-only">
        <caption>Scrobbles by hour, {label}</caption>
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
  )
}
