import { useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { useScrobbleHistory } from '../lib/scrobbles'
import { albumFinder, artistFinder } from '../lib/normalise'
import { href } from '../lib/router'
import { cx, timeAgo } from '../lib/format'
import {
  buildBuckets,
  formatChange,
  granularityFor,
  listeningClock,
  periodStats,
  textBar,
  toSeries,
  topItems,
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
          <TopLists stats={stats} />
          <OverTime rows={rows!} stats={stats} />
          <Clock stats={stats} />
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
const SHADES = ['·', '░', '▒', '▓', '█']

/** When you listen: weekday × hour in local time, in block characters. */
function Clock({ stats }: { stats: PeriodStats }) {
  const grid = useMemo(() => listeningClock(stats.rows), [stats.rows])
  const max = Math.max(1, ...grid.flat())
  return (
    <section aria-labelledby="clock-head">
      <h2 className={lib.sectionLabel} id="clock-head">
        listening clock
      </h2>
      <table className={s.clock}>
        <caption className="sr-only">Scrobbles by weekday and hour, last {stats.days} days</caption>
        <thead>
          <tr>
            <td />
            {grid[0]!.map((_, h) => (
              <th key={h} scope="col" aria-label={`${h}:00`}>
                {h % 6 === 0 ? String(h).padStart(2, '0') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.map((hours, d) => (
            <tr key={d}>
              <th scope="row">{DAYS[d]}</th>
              {hours.map((c, h) => (
                <td key={h} title={`${DAYS[d]} ${h}:00 · ${c}`} aria-label={`${c}`} className={cx(!c && s.clockEmpty)}>
                  {SHADES[c ? Math.max(1, Math.round((c / max) * 4)) : 0]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
