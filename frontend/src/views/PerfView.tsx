import { useEffect, useState } from 'react'
import type { AdminSample, AdminStatus, Listener, Source } from '../api/niche'
import { useApp } from '../AppContext'
import { useIsAdmin } from '../lib/admin'
import { browserPerf, formatReport, hostProblems } from '../lib/perf'
import { fetchPlays } from '../lib/scrobbles'
import { textBar, type Scrobble } from '../lib/stats'
import { cx, plural, timeAgo } from '../lib/format'
import { Sparkline } from '../components/StackedChart'
import { Status } from '../components/Status'
import { Stats } from './StatsView'
import lib from '../components/Library.module.css'
import s from '../components/Perf.module.css'

const MB = (n: number) => `${Math.round(n / 1e6)} MB`
function size(n: number) {
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? MB(n) : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`
}
function uptime(sec: number) {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${Math.floor(sec % 60)}s`
}
const ms = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${Math.round(v)} ms`)
const when = (iso: string | null | undefined) => (iso ? timeAgo(Date.parse(iso) / 1000) : '–')

/** Runs `fn` now and every `every` ms while the page is visible; stops when it is hidden. */
function useVisibleInterval(fn: () => void, every: number, deps: unknown[]) {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const start = () => {
      clearInterval(timer)
      if (document.hidden) return
      fn()
      timer = setInterval(fn, every)
    }
    start()
    document.addEventListener('visibilitychange', start)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', start)
    }
  }, deps)
}

/** The admin perf tab. Hiding the tab is a convenience; the sidecar refuses non-admins. */
export function PerfView() {
  const isAdmin = useIsAdmin()
  if (isAdmin === false)
    return (
      <section>
        <header className={lib.pageHead}>
          <h1 className={lib.pageTitle}>perf</h1>
        </header>
        <p>admins only.</p>
      </section>
    )
  return <PerfPage />
}

function PerfPage() {
  const { niche } = useApp()
  const [status, setStatus] = useState<AdminStatus>()
  const [samples, setSamples] = useState<AdminSample[]>([])
  const [error, setError] = useState<Error>()
  const [, setTick] = useState(0)

  useVisibleInterval(
    () => {
      niche.adminStatus().then(
        (st) => (setStatus(st), setError(undefined)),
        (e: Error) => setError(e),
      )
      setTick((n) => n + 1) // re-reads the browser numbers
    },
    5000,
    [niche],
  )
  useVisibleInterval(() => void niche.adminHistory().then((h) => setSamples(h.samples), () => {}), 10_000, [niche])

  if (error && (error as { code?: number }).code === 403)
    return (
      <section>
        <header className={lib.pageHead}>
          <h1 className={lib.pageTitle}>perf</h1>
        </header>
        <p>admins only.</p>
      </section>
    )
  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <h1 className={lib.pageTitle}>perf</h1>
        <span className={s.muted}>{status ? `updated ${new Date(status.at).toLocaleTimeString()} · every 5 s` : ''}</span>
      </header>
      {!status ? (
        <Status error={error} loading={!error} onRetry={() => setError(undefined)} />
      ) : (
        <>
          <StatusLine status={status} reachable={!error} />
          {error && <p className={s.muted}>The sidecar stopped answering ({error.message}); showing the last snapshot.</p>}
          <Host status={status} />
          <Versions status={status} />
          <Live samples={samples} status={status} />
          <Requests status={status} />
          <Users status={status} />
          <Storage status={status} />
          <Jobs status={status} />
        </>
      )}
      {status && <Listening />}
      <Browser users={status?.users} />
    </section>
  )
}

function Indicator({ ok, name, detail }: { ok: boolean; name: string; detail: string }) {
  // A glyph and a word, never colour alone.
  return (
    <li className={cx(s.indicator, !ok && s.bad)}>
      <span className={s.glyph}>{ok ? '[ ok ]' : '[ !! ]'}</span> {name}
      <span className={s.muted}> {detail}</span>
    </li>
  )
}

function StatusLine({ status, reachable }: { status: AdminStatus; reachable: boolean }) {
  const scan = status.scan
  const problems = hostProblems(status.host)
  return (
    <ul className={s.statusLine} aria-label="Status">
      <Indicator ok={reachable} name="sidecar" detail={reachable ? 'answering' : 'not answering'} />
      <Indicator ok={status.navidrome.ok} name="navidrome" detail={status.navidrome.ok ? ms(status.navidrome.value.ms) : status.navidrome.reason} />
      <Indicator ok={scan.ok} name="library scan" detail={scan.ok ? (scan.value.scanning ? 'scanning…' : 'idle') : scan.reason} />
      <Indicator ok={!problems.length} name="host" detail={problems.join(' · ') || 'healthy'} />
    </ul>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  )
}

function value<T>(src: Source<T>, show: (v: T) => string) {
  return src.ok ? show(src.value) : `unavailable (${src.reason})`
}

function Versions({ status }: { status: AdminStatus }) {
  const m = status.metrics
  const started = m.ok ? Number(m.value.process_start_time_seconds) : NaN
  return (
    <section aria-labelledby="ver-head">
      <h2 className={lib.sectionLabel} id="ver-head">
        uptime and versions
      </h2>
      <dl className={s.pairs}>
        <Row k="sidecar uptime" v={uptime(status.sidecar.uptime)} />
        <Row k="navidrome uptime" v={Number.isFinite(started) ? uptime(Date.now() / 1000 - started) : m.ok ? '–' : `unavailable (${m.reason})`} />
        <Row k="node" v={status.sidecar.node} />
        <Row k="navidrome" v={value(status.navidrome, (n) => n.version ?? '–')} />
        <Row k="app build" v={`${__GIT_COMMIT__} · ${new Date(__BUILD_TIME__).toLocaleString()}`} />
        {m.ok && (
          <Row
            k="navidrome internals"
            v={[
              m.value.process_resident_memory_bytes !== undefined && `${MB(Number(m.value.process_resident_memory_bytes))} rss`,
              m.value.go_goroutines !== undefined && `${m.value.go_goroutines} goroutines`,
              m.value['db.media'] !== undefined && `${m.value['db.media']} tracks, ${m.value['db.album']} albums, ${m.value['db.artist']} artists`,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        )}
        {status.scan.ok && (
          <Row k="library scan" v={`${status.scan.value.count} tracks · ${status.scan.value.folderCount} folders · last ${when(status.scan.value.lastScan)}`} />
        )}
      </dl>
    </section>
  )
}

const pct = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`

/** The whole machine (the sidecar reads the host's /proc and /sys): what to watch on a VPS. */
function Host({ status }: { status: AdminStatus }) {
  const { cpu, io, memory: m, temps, load, cpus } = status.host
  const used = m.total - m.available
  const swapUsed = m.swapTotal - m.swapFree
  const hottest = [...temps].sort((a, b) => b.celsius - a.celsius)
  return (
    <section aria-labelledby="host-head">
      <h2 className={lib.sectionLabel} id="host-head">
        host
      </h2>
      <dl className={s.pairs}>
        <Row k="cpu" v={cpu ? `${cpu.busy}% busy · ${cpu.iowait}% iowait · ${cpu.steal}% steal · ${cpus} CPUs` : `${cpus} CPUs · measuring…`} />
        <Row k="load" v={`${load.map((l) => l.toFixed(2)).join(' ')} (1, 5, 15 min)`} />
        <dt>memory</dt>
        <dd>
          <span className={s.bar} aria-hidden>
            {textBar(used, m.total, 10).padEnd(10, '░')}
          </span>{' '}
          {size(used)} / {size(m.total)} ({pct(used, m.total)}) · {size(m.available)} available
        </dd>
        <Row k="swap" v={m.swapTotal ? `${size(swapUsed)} / ${size(m.swapTotal)} (${pct(swapUsed, m.swapTotal)})` : 'none'} />
        <dt>temperature</dt>
        <dd>
          {hottest.length ? (
            <details>
              <summary>
                {Math.round(hottest[0]!.celsius)} °C hottest ({hottest[0]!.name}) · {plural(hottest.length, 'sensor')}
              </summary>
              {hottest.map((t) => (
                <div key={t.name}>
                  {t.name}: {t.celsius.toFixed(1)} °C
                </div>
              ))}
            </details>
          ) : (
            'no sensors (usual on a VPS)'
          )}
        </dd>
        <Row k="disk i/o" v={io ? `${size(io.read)}/s read · ${size(io.write)}/s written` : 'measuring…'} />
        <Row k="uptime" v={uptime(status.host.uptime)} />
      </dl>
    </section>
  )
}

function Live({ samples, status }: { samples: AdminSample[]; status: AdminStatus }) {
  const charts: Array<[string, Array<number | null>, string]> = [
    ['host cpu', samples.map((x) => x.cpu), status.host.cpu ? `${status.host.cpu.busy}%` : '–'],
    ['host memory', samples.map((x) => x.memUsed), size(status.host.memory.total - status.host.memory.available)],
    ...(status.host.temps.length ? [['hottest sensor', samples.map((x) => x.temp), `${Math.round(Math.max(...status.host.temps.map((t) => t.celsius)))} °C`] as [string, Array<number | null>, string]] : []),
    ['sidecar memory', samples.map((x) => x.rss), MB(status.sidecar.rss)],
    ['event-loop delay p99', samples.map((x) => x.loopP99), `${status.sidecar.loopP99} ms (p50 ${status.sidecar.loopP50} ms)`],
    ['host load (1 min)', samples.map((x) => x.load1), status.host.load[0]!.toFixed(2)],
    ['navidrome ping', samples.map((x) => x.pingMs), status.navidrome.ok ? ms(status.navidrome.value.ms) : 'unreachable'],
    ['requests per minute', samples.map((x) => x.rpm), String(status.requests.perMinute)],
  ]
  return (
    <section aria-labelledby="live-head">
      <h2 className={lib.sectionLabel} id="live-head">
        last hour
      </h2>
      <ul className={s.sparks}>
        {charts.map(([label, values, now]) => (
          <li key={label}>
            <span className={s.muted}>{label}</span>
            <Sparkline values={values} label={`${label}, last hour; now ${now}`} />
            <span className={s.num}>{now}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Requests({ status }: { status: AdminStatus }) {
  return (
    <section aria-labelledby="req-head">
      <h2 className={lib.sectionLabel} id="req-head">
        requests · last hour
      </h2>
      <table className={s.table}>
        <thead>
          <tr>
            <th scope="col">route</th>
            <th scope="col">count</th>
            <th scope="col">p50</th>
            <th scope="col">p95</th>
            <th scope="col">4xx</th>
            <th scope="col">5xx</th>
          </tr>
        </thead>
        <tbody>
          {status.requests.routes.map((r) => (
            <tr key={r.route}>
              <th scope="row">{r.route}</th>
              <td>{r.count}</td>
              <td>{ms(r.p50)}</td>
              <td>{ms(r.p95)}</td>
              <td>{r.errors4xx || ''}</td>
              <td className={cx(r.errors5xx > 0 && s.badCell)}>{r.errors5xx || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

// Who used the app: the sidecar's own requests (app loads and, since F19, every track start).
function Users({ status }: { status: AdminStatus }) {
  return (
    <section aria-labelledby="users-head">
      <h2 className={lib.sectionLabel} id="users-head">
        users
      </h2>
      {status.users.length ? (
        <table className={s.table}>
          <thead>
            <tr>
              <th scope="col">user</th>
              <th scope="col">requests (last hour)</th>
              <th scope="col">last online</th>
            </tr>
          </thead>
          <tbody>
            {status.users.map((u) => (
              <tr key={u.user}>
                <th scope="row">{u.user}</th>
                <td>{u.requests}</td>
                <td title={new Date(u.lastSeen).toLocaleString()}>{when(u.lastSeen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className={s.muted}>nobody yet.</p>
      )}
    </section>
  )
}

/** Every user's play history. Picking one shows their stats; fetched on demand, never cached. */
function Listening() {
  const { niche } = useApp()
  const [users, setUsers] = useState<Listener[] | Error>()
  const [pick, setPick] = useState<string>()
  const [rows, setRows] = useState<Scrobble[] | Error>()

  useEffect(() => {
    niche.adminListeners().then(
      (r) => setUsers(r.users),
      (e: Error) => setUsers(e),
    )
  }, [niche])
  useEffect(() => {
    if (!pick) return
    let live = true
    setRows(undefined)
    fetchPlays(niche, pick).then(
      (r) => live && setRows(r),
      (e: Error) => live && setRows(e),
    )
    return () => {
      live = false
    }
  }, [niche, pick])

  return (
    <section aria-labelledby="listening-head">
      <h2 className={lib.sectionLabel} id="listening-head">
        listening history
      </h2>
      {!users ? (
        <p className={s.muted}>Loading…</p>
      ) : users instanceof Error ? (
        <p className={s.muted}>unavailable ({users.message}).</p>
      ) : !users.length ? (
        <p className={s.muted}>nobody has played anything yet.</p>
      ) : (
        <table className={s.table}>
          <thead>
            <tr>
              <th scope="col">user</th>
              <th scope="col">plays</th>
              <th scope="col">last played</th>
              <td />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.user}>
                <th scope="row">{u.user}</th>
                <td>{u.plays.toLocaleString()}</td>
                <td title={u.lastUts ? new Date(u.lastUts * 1000).toLocaleString() : undefined}>{u.lastUts ? timeAgo(u.lastUts) : '–'}</td>
                <td>
                  <button className="link-button" aria-pressed={pick === u.user} onClick={() => setPick(pick === u.user ? undefined : u.user)}>
                    {pick === u.user ? '[ hide ]' : '[ show ]'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pick && (
        <section aria-label={`Stats for ${pick}`}>
          <h3 className={lib.sectionLabel}>stats · {pick}</h3>
          {!rows ? <p className={s.muted}>Loading…</p> : rows instanceof Error ? <p className={s.muted}>unavailable ({rows.message}).</p> : <Stats rows={rows} />}
        </section>
      )}
    </section>
  )
}

function Storage({ status }: { status: AdminStatus }) {
  const img = status.storage.images
  const disk = status.host.disk
  return (
    <section aria-labelledby="disk-head">
      <h2 className={lib.sectionLabel} id="disk-head">
        storage
      </h2>
      <dl className={s.pairs}>
        <dt>image cache</dt>
        <dd>
          {img.ok ? (
            img.value.limit ? (
              <>
                <span className={s.bar} aria-hidden>
                  {textBar(img.value.bytes, img.value.limit, 10).padEnd(10, '░')}
                </span>{' '}
                {size(img.value.bytes)} / {size(img.value.limit)} · {img.value.files} files
              </>
            ) : (
              `${size(img.value.bytes)} · ${img.value.files} files`
            )
          ) : (
            `unavailable (${img.reason})`
          )}
        </dd>
        <Row k="free disk (./data, host)" v={value(disk, (d) => `${size(d.free)} of ${size(d.total)}`)} />
        {status.storage.files.ok ? (
          Object.entries(status.storage.files.value).map(([name, n]) => <Row key={name} k={name} v={size(n)} />)
        ) : (
          <Row k="sidecar files" v={`unavailable (${status.storage.files.reason})`} />
        )}
      </dl>
    </section>
  )
}

function Jobs({ status }: { status: AdminStatus }) {
  const { client, notify } = useApp()
  const [busy, setBusy] = useState<string>()
  async function run(name: string, job: () => Promise<unknown>, done = `${name}: done`) {
    setBusy(name)
    try {
      await job()
      notify(done)
    } catch (err) {
      notify(err instanceof Error ? err.message : `${name} failed`, 'error')
    } finally {
      setBusy(undefined)
    }
  }
  const scan = status.scan
  return (
    <section aria-labelledby="jobs-head">
      <h2 className={lib.sectionLabel} id="jobs-head">
        background jobs
      </h2>
      <dl className={s.pairs}>
        <dt>library scan</dt>
        <dd>
          {scan.ok ? (scan.value.scanning ? 'scanning…' : 'idle') : `unavailable (${scan.reason})`}
          {scan.ok && ` · last ${when(scan.value.lastScan)}`}{' '}
          <button className="link-button" disabled={!!busy || (scan.ok && scan.value.scanning)} onClick={() => run('rescan', client.startScan, 'Rescan started. New albums show up once it finishes and the page reloads.')}>
            [ rescan ]
          </button>
        </dd>
      </dl>
    </section>
  )
}

function Browser({ users }: { users?: AdminStatus['users'] }) {
  const { notify } = useApp()
  const p = browserPerf(performance.getEntriesByType('measure'), performance.getEntriesByType('resource') as PerformanceResourceTiming[])
  const report = () =>
    formatReport(p, {
      build: `${__GIT_COMMIT__} (${__BUILD_TIME__})`,
      time: new Date().toISOString(),
      'user agent': navigator.userAgent,
      'service worker': navigator.serviceWorker?.controller ? 'active' : 'off',
    }, users)
  async function copy() {
    const text = report()
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // No Clipboard API on plain-HTTP LAN access: fall back to a selected textarea.
      const area = document.createElement('textarea')
      area.value = text
      document.body.append(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    notify('Copied the report')
  }
  return (
    <section aria-labelledby="browser-head">
      <h2 className={lib.sectionLabel} id="browser-head">
        this browser
      </h2>
      <dl className={s.pairs}>
        <Row k="click to play" v={`median ${ms(p.clickToPlay.median)} · latest ${ms(p.clickToPlay.latest)} · ${p.clickToPlay.count} plays`} />
        <Row k="track-to-track gap" v={`median ${ms(p.gap.median)} · latest ${ms(p.gap.latest)} · ${p.gap.count} changes`} />
        <Row k="getCoverArt" v={`p50 ${ms(p.covers.p50)} · p95 ${ms(p.covers.p95)} · ${p.covers.cached} cached, ${p.covers.network} from the network`} />
        <Row k="/rest" v={`p50 ${ms(p.rest.p50)} · p95 ${ms(p.rest.p95)} · ${p.rest.count} requests`} />
        <Row k="/niche" v={`p50 ${ms(p.niche.p50)} · p95 ${ms(p.niche.p95)} · ${p.niche.count} requests`} />
      </dl>
      <button className="link-button" onClick={copy}>
        [ copy as text ]
      </button>
    </section>
  )
}
