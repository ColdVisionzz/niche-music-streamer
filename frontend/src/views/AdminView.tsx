import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import type { AdminSample, AdminStatus, Listener, Source } from '../api/niche'
import { useApp } from '../AppContext'
import { useIsAdmin } from '../lib/admin'
import { browserPerf, formatReport, hostProblems } from '../lib/perf'
import { useNowPlaying } from '../lib/nowPlaying'
import { fetchPlays } from '../lib/scrobbles'
import type { Scrobble } from '../lib/stats'
import { cx, plural, timeAgo } from '../lib/format'
import { Sparkline } from '../components/StackedChart'
import { Status } from '../components/Status'
import { Stats } from './StatsView'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import { href } from '../lib/router'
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

/** The admin tab (once "perf"). Hiding the tab is a convenience; the sidecar refuses non-admins. */
export function AdminView() {
  const isAdmin = useIsAdmin()
  if (isAdmin === false)
    return (
      <section>
        <header className={lib.pageHead}>
          <h1 className={lib.pageTitle}>admin</h1>
        </header>
        <p>admins only.</p>
      </section>
    )
  return <AdminPage />
}

function AdminPage() {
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
          <h1 className={lib.pageTitle}>admin</h1>
        </header>
        <p>admins only.</p>
      </section>
    )
  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <h1 className={lib.pageTitle}>admin</h1>
        <span className={s.muted}>{status ? `updated ${new Date(status.at).toLocaleTimeString('sv-SE')} · every 5 s` : ''}</span>
      </header>
      {!status ? (
        <Status error={error} loading={!error} onRetry={() => setError(undefined)} />
      ) : (
        <>
          <StatusLine status={status} reachable={!error} />
          {error && <p className={s.muted}>The sidecar stopped answering ({error.message}); showing the last snapshot.</p>}
          <Accounts seen={status.users} />
          <Library status={status} />
          <Machine samples={samples} status={status} />
          <Requests status={status} />
          <div className={s.columns}>
            <Versions status={status} />
            <Storage status={status} />
          </div>
        </>
      )}
      <Browser users={status?.users} />
    </section>
  )
}

function Indicator({ ok, name, detail }: { ok: boolean; name: string; detail: string }) {
  // A glyph and a word, never colour alone.
  return (
    <li className={cx(s.indicator, !ok && s.bad)}>
      <span className={s.glyph} aria-hidden="true">
        {ok ? <I.Check /> : '!'}
      </span>
      <span className="sr-only">{ok ? 'ok:' : 'problem:'}</span> {name}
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

/** How full something is, as a short bar before its numbers (which say it to a reader). */
const Meter = ({ of }: { of: number }) => <span className={s.meter} style={{ '--w': `${Math.min(100, Math.round(of * 100))}%` } as CSSProperties} aria-hidden />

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
  const internals = m.ok && [
    m.value.process_resident_memory_bytes !== undefined && `${MB(Number(m.value.process_resident_memory_bytes))} rss`,
    m.value.go_goroutines !== undefined && `${m.value.go_goroutines} goroutines`,
  ].filter(Boolean).join(' · ')
  return (
    <section aria-labelledby="ver-head">
      <h2 className={cx('section-title', s.head)} id="ver-head">
        versions and uptime
      </h2>
      <dl className={s.pairs}>
        <Row k="app build" v={`${__GIT_COMMIT__} · ${new Date(__BUILD_TIME__).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}`} />
        <Row k="navidrome" v={value(status.navidrome, (n) => n.version ?? '–')} />
        <Row k="node" v={status.sidecar.node} />
        <Row k="host up" v={uptime(status.host.uptime)} />
        <Row k="navidrome up" v={Number.isFinite(started) ? uptime(Date.now() / 1000 - started) : m.ok ? '–' : `unavailable (${m.reason})`} />
        <Row k="sidecar up" v={uptime(status.sidecar.uptime)} />
        {internals && <Row k="navidrome internals" v={internals} />}
      </dl>
    </section>
  )
}

const pct = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`

/** One gauge: its name, the number now, how full it is where it can fill up, the last hour, and the small print. */
function Gauge({ name, now, of, values, children }: { name: string; now: string; /** 0–1. */ of?: number; values?: Array<number | null>; children?: ReactNode }) {
  return (
    <li className={s.gauge}>
      <span className={s.gaugeName}>{name}</span>
      <span className={s.gaugeNow}>{now}</span>
      {of !== undefined && <Meter of={of} />}
      {/* Two readings make the first line; until then, and for what has no history, no empty axis. */}
      {values && values.filter((v) => v !== null).length > 1 && <Sparkline values={values} label={`${name}, last hour; now ${now}`} />}
      {children && <div className={s.gaugeMore}>{children}</div>}
    </li>
  )
}

/** The whole machine (the sidecar reads the host's /proc and /sys) and the two services on it: what to watch on a VPS. */
function Machine({ samples, status }: { samples: AdminSample[]; status: AdminStatus }) {
  const { cpu, io, memory: m, temps, load, cpus, disk } = status.host
  const used = m.total - m.available
  const swapUsed = m.swapTotal - m.swapFree
  const hottest = [...temps].sort((a, b) => b.celsius - a.celsius)
  const img = status.storage.images
  return (
    <section aria-labelledby="host-head">
      <h2 className={cx('section-title', s.head)} id="host-head">
        machine <span className={s.how}>now, and the last hour</span>
      </h2>
      <ul className={s.gauges}>
        <Gauge name="cpu" now={cpu ? `${cpu.busy}%` : '…'} values={samples.map((x) => x.cpu)}>
          {cpu ? `${plural(cpus, 'core')} · ${cpu.iowait}% iowait · ${cpu.steal}% steal` : `${plural(cpus, 'core')} · measuring…`}
        </Gauge>
        <Gauge name="memory" now={size(used)} of={used / m.total} values={samples.map((x) => x.memUsed)}>
          {pct(used, m.total)} of {size(m.total)} · {m.swapTotal ? `swap ${size(swapUsed)} of ${size(m.swapTotal)}` : 'no swap'}
        </Gauge>
        <Gauge name="load" now={load[0]!.toFixed(2)} values={samples.map((x) => x.load1)}>
          {load[1]!.toFixed(2)} over 5 min · {load[2]!.toFixed(2)} over 15
        </Gauge>
        <Gauge name="disk" now={disk.ok ? size(disk.value.total - disk.value.free) : '–'} of={disk.ok ? 1 - disk.value.free / disk.value.total : undefined}>
          {disk.ok ? `${pct(disk.value.total - disk.value.free, disk.value.total)} of ${size(disk.value.total)} · ${size(disk.value.free)} free` : `unavailable (${disk.reason})`}
          <br />
          {io ? `${size(io.read)}/s read · ${size(io.write)}/s written` : 'measuring…'}
        </Gauge>
        {hottest.length > 0 && (
          <Gauge name="temperature" now={`${Math.round(hottest[0]!.celsius)} °C`} values={samples.map((x) => x.temp)}>
            <details>
              <summary>
                {hottest[0]!.name}, hottest of {plural(hottest.length, 'sensor')}
              </summary>
              {hottest.map((x) => (
                <div key={x.name}>
                  {x.name}: {x.celsius.toFixed(1)} °C
                </div>
              ))}
            </details>
          </Gauge>
        )}
        <Gauge name="requests" now={`${status.requests.perMinute} / min`} values={samples.map((x) => x.rpm)}>
          {status.requests.total.toLocaleString()} in the last hour
        </Gauge>
        <Gauge name="navidrome ping" now={status.navidrome.ok ? ms(status.navidrome.value.ms) : 'no answer'} values={samples.map((x) => x.pingMs)} />
        <Gauge name="sidecar" now={MB(status.sidecar.rss)} values={samples.map((x) => x.rss)}>
          event loop {status.sidecar.loopP99} ms late at p99, {status.sidecar.loopP50} ms at p50
        </Gauge>
        <Gauge name="image cache" now={img.ok ? size(img.value.bytes) : '–'} of={img.ok && img.value.limit ? img.value.bytes / img.value.limit : undefined}>
          {img.ok ? `${img.value.files.toLocaleString()} files${img.value.limit ? ` · room for ${size(img.value.limit)}` : ''}` : `unavailable (${img.reason})`}
        </Gauge>
      </ul>
    </section>
  )
}

function Requests({ status }: { status: AdminStatus }) {
  const { routes } = status.requests
  const most = Math.max(1, ...routes.map((r) => r.count))
  return (
    <section aria-labelledby="req-head">
      <h2 className={cx('section-title', s.head)} id="req-head">
        requests <span className={s.how}>last hour</span>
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
          {routes.map((r) => (
            <tr key={r.route}>
              <th scope="row" className={s.route} style={{ '--w': `${(100 * r.count) / most}%` } as CSSProperties}>
                {r.route}
              </th>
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

type Account = { user: string; plays: number; lastUts: number; lastSeen?: string }

/**
 * One row per account the sidecar knows: a play log (a new account starts an empty
 * one) or a request seen from the app. Names are lowercased, as Navidrome treats them. Opening one
 * shows the stats tab's view of their history. Most plays first.
 */
function accountList(listeners: Listener[], seen: AdminStatus['users']): Account[] {
  const by = new Map<string, Account>(listeners.map((l) => [l.user.toLowerCase(), { ...l, user: l.user.toLowerCase() }]))
  for (const u of seen) {
    const k = u.user.toLowerCase()
    const a = by.get(k) ?? { user: k, plays: 0, lastUts: 0 }
    if (!a.lastSeen || u.lastSeen > a.lastSeen) a.lastSeen = u.lastSeen
    by.set(k, a)
  }
  return [...by.values()].sort((a, b) => b.plays - a.plays || a.user.localeCompare(b.user))
}

function Accounts({ seen }: { seen: AdminStatus['users'] }) {
  const { niche, client, notify } = useApp()
  const [listeners, setListeners] = useState<Listener[] | Error>()
  const [pick, setPick] = useState('')
  const [adding, setAdding] = useState(false)
  const nowPlaying = useNowPlaying()
  const [rows, setRows] = useState<Scrobble[] | Error>()
  const reload = () =>
    niche.adminListeners().then(
      (r) => setListeners(r.users),
      (e: Error) => setListeners(e),
    )

  useEffect(() => void reload(), [niche])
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

  const accounts = listeners instanceof Array ? accountList(listeners, seen) : []
  const me = client.credentials.username.toLowerCase()

  async function act(job: () => Promise<{ user: string }>, done: (user: string) => string, next: (user: string) => string) {
    try {
      const { user } = await job()
      notify(done(user))
      await reload()
      setPick(next(user.toLowerCase()))
      return true
    } catch (err) {
      notify(err instanceof Error ? err.message : 'that did not work.', 'error')
      return false
    }
  }

  const most = Math.max(1, ...accounts.map((a) => a.plays))
  return (
    <section aria-labelledby="accounts-head">
      <div className={s.headRow}>
        <h2 className={cx('section-title', s.head)} id="accounts-head">
          users {accounts.length > 0 && <span className={s.how}>{accounts.length}</span>}
        </h2>
        <button className="btn" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          {adding ? 'cancel' : '+ new user'}
        </button>
      </div>
      {adding && (
        <NewAccount
          onCreate={async (pw, user, password) => {
            const ok = await act(() => niche.adminCreateUser(pw, user, password), (u) => `Created ${u}. They sign in with that username and password.`, (u) => u)
            if (ok) setAdding(false)
            return ok
          }}
        />
      )}
      {!listeners ? (
        <p className={s.muted}>Loading…</p>
      ) : listeners instanceof Error ? (
        <p className={s.muted}>unavailable ({listeners.message}).</p>
      ) : (
        <ul className={s.users}>
          {accounts.map((a) => {
            const playing = nowPlaying.find((e) => e.username.toLowerCase() === a.user)
            const open = a.user === pick
            return (
              <li key={a.user} className={cx(s.user, open && s.userOpen)}>
                <button className={s.userRow} aria-expanded={open} onClick={() => setPick(open ? '' : a.user)}>
                  <span className={cx(s.initial, playing && s.initialOn)} aria-hidden="true">
                    {a.user[0]}
                  </span>
                  <span className={s.userWho}>
                    <span className={s.userName}>
                      {a.user}
                      {a.user === me && <span className={s.how}>you</span>}
                    </span>
                    <span className={s.userDoing}>{playing ? `playing ${playing.title} · ${playing.artist}` : a.lastUts ? `last played ${timeAgo(a.lastUts)}` : 'nothing played yet'}</span>
                  </span>
                  <span className={s.userSeen} title={a.lastSeen && new Date(a.lastSeen).toLocaleString('sv-SE')}>
                    {playing ? 'online now' : a.lastSeen ? `online ${when(a.lastSeen)}` : 'not online lately'}
                  </span>
                  <span className={s.userPlays}>
                    {a.plays.toLocaleString()} {a.plays === 1 ? 'play' : 'plays'}
                    <Meter of={a.plays / most} />
                  </span>
                  <I.Down />
                </button>
                {open && (
                  <div className={s.userMore}>
                    {a.user !== me && (
                      <Confirm
                        label={`remove ${a.user}`}
                        warning={`Removes ${a.user}'s account: they can no longer sign in, and Navidrome drops their playlists and play counts. Their play history here is kept on disk.`}
                        onConfirm={(pw) => act(() => niche.adminRemoveUser(pw, a.user), (u) => `Removed ${u}`, () => '')}
                      />
                    )}
                    {!rows ? <p className={s.muted}>Loading…</p> : rows instanceof Error ? <p className={s.muted}>unavailable ({rows.message}).</p> : <Stats rows={rows} />}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** A destructive action: it asks for your own password, which also proves it is you at the keyboard. */
function Confirm({ label, warning, onConfirm }: { label: string; warning: string; onConfirm: (password: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  if (!open)
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        {label}
      </button>
    )
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    if (!(await onConfirm(password))) setBusy(false)
  }
  return (
    <form className={s.form} onSubmit={submit}>
      <p className={s.warn}>{warning}</p>
      <label className={s.field}>
        <span className="label">your password</span>
        <input type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <div className={s.actions}>
        <button className="btn btn-primary" disabled={busy || !password}>
          {busy ? 'working…' : label}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          cancel
        </button>
      </div>
    </form>
  )
}

/** A regular (non-admin) account, signed in to with this username and password. */
function NewAccount({ onCreate }: { onCreate: (adminPassword: string, user: string, password: string) => Promise<boolean> }) {
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [mine, setMine] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    if (await onCreate(mine, user.trim(), password)) [setUser, setPassword, setMine].forEach((set) => set(''))
    setBusy(false)
  }
  return (
    <form className={cx(s.form, s.newUser)} onSubmit={submit} aria-label="New user">
      <label className={s.field}>
        <span className="label">username</span>
        <input required autoFocus maxLength={64} pattern="[\w.\-]+" title="letters, digits, dots, dashes or underscores" autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} />
      </label>
      <label className={s.field}>
        <span className="label">their password (8 or more characters)</span>
        <input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <label className={s.field}>
        <span className="label">your password</span>
        <input type="password" required autoComplete="current-password" value={mine} onChange={(e) => setMine(e.target.value)} />
      </label>
      <div>
        <button className="btn btn-primary" disabled={busy || !user.trim() || password.length < 8 || !mine}>
          {busy ? 'creating…' : 'create user'}
        </button>
      </div>
    </form>
  )
}

/** The sidecar's own files: what a backup of ./data holds. */
function Storage({ status }: { status: AdminStatus }) {
  const { files } = status.storage
  return (
    <section aria-labelledby="disk-head">
      <h2 className={cx('section-title', s.head)} id="disk-head">
        files <span className={s.how}>in ./data</span>
      </h2>
      <dl className={s.pairs}>
        {files.ok ? (
          Object.entries(files.value)
            .sort(([, a], [, b]) => b - a)
            .map(([name, n]) => <Row key={name} k={name} v={size(n)} />)
        ) : (
          <Row k="sidecar files" v={`unavailable (${files.reason})`} />
        )}
      </dl>
    </section>
  )
}

function Library({ status }: { status: AdminStatus }) {
  const { client, notify } = useApp()
  const [busy, setBusy] = useState(false)
  async function rescan() {
    setBusy(true)
    try {
      await client.startScan()
      notify('rescan started: new albums show up once it finishes and the page reloads')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'rescan failed', 'error')
    } finally {
      setBusy(false)
    }
  }
  const { scan, metrics: m } = status
  const counted = (key: string) => (m.ok && m.value[key] !== undefined ? Number(m.value[key]) : undefined)
  const facts: Array<[string, number | undefined]> = [
    ['tracks', scan.ok ? scan.value.count : counted('db.media')],
    ['albums', counted('db.album')],
    ['artists', counted('db.artist')],
    ['folders', scan.ok ? scan.value.folderCount : undefined],
  ]
  const scanning = scan.ok && scan.value.scanning
  return (
    <section aria-labelledby="lib-head">
      <div className={s.headRow}>
        <h2 className={cx('section-title', s.head)} id="lib-head">
          library <span className={s.how}>{scan.ok ? (scanning ? 'scanning…' : `scanned ${when(scan.value.lastScan)}`) : `unavailable (${scan.reason})`}</span>
        </h2>
        <span className={s.headSide}>
          <a className="btn" href={href('tidy')}>
            check the tags
          </a>
          <button className="btn" disabled={busy || scanning} onClick={rescan}>
            rescan
          </button>
        </span>
      </div>
      <dl className={s.facts}>
        {facts.map(
          ([name, n]) =>
            n !== undefined && (
              <div key={name}>
                <dd>{n.toLocaleString()}</dd>
                <dt>{name}</dt>
              </div>
            ),
        )}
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
    notify('copied the report')
  }
  return (
    <section aria-labelledby="browser-head">
      <h2 className={cx('section-title', s.head)} id="browser-head">
        this browser
      </h2>
      <dl className={s.pairs}>
        <Row k="click to play" v={`median ${ms(p.clickToPlay.median)} · latest ${ms(p.clickToPlay.latest)} · ${p.clickToPlay.count} plays`} />
        <Row k="track-to-track gap" v={`median ${ms(p.gap.median)} · latest ${ms(p.gap.latest)} · ${p.gap.count} changes`} />
        <Row k="getCoverArt" v={`p50 ${ms(p.covers.p50)} · p95 ${ms(p.covers.p95)} · ${p.covers.cached} cached, ${p.covers.network} from the network`} />
        <Row k="/rest" v={`p50 ${ms(p.rest.p50)} · p95 ${ms(p.rest.p95)} · ${p.rest.count} requests`} />
        <Row k="/niche" v={`p50 ${ms(p.niche.p50)} · p95 ${ms(p.niche.p95)} · ${p.niche.count} requests`} />
      </dl>
      <button className={cx('btn', s.copy)} onClick={copy}>
        copy as text
      </button>
    </section>
  )
}
