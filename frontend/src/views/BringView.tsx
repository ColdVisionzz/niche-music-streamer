import { useMemo, useState } from 'react'
import type { Play } from '../api/niche'
import { useApp } from '../AppContext'
import { CharBar } from '../components/Keep'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import { missingAlbums, onlyNew, parseHistory, type Brought, type Via } from '../lib/bringHistory'
import { cx, plural } from '../lib/format'
import { useLibrary } from '../lib/library'
import { albumFinder } from '../lib/normalise'
import { artistKey } from '../lib/radio'
import { usePlayHistory } from '../lib/scrobbles'
import { isoDate } from '../lib/stats'
import { unzipText } from '../lib/unzip'
import s from './Bring.module.css'

const NAMES: Record<Via, string> = { spotify: 'spotify', lastfm: 'last.fm', listenbrainz: 'listenbrainz' }
/** Plays a request, well under the sidecar's limit on its size. */
const BATCH = 2000
/** The histories in an export, not its playlists, follows and payments. */
const HISTORY = /(streaming_?history|endsong|scrobble|listen|last\.?fm)[^/]*\.(json|jsonl|csv)$|(^|\/)listens\/.*\.jsonl$/i
const day = (uts: number) => isoDate(new Date(uts * 1000))
const n = (x: number) => x.toLocaleString('en')

interface Plan {
  plays: Array<Play & { via: Via }>
  /** Everything the files held that counts, before repeats went. */
  found: number
  short: number
  other: number
}

/** Bring a listening history from another service: choose the files, look at what is in them, bring it. */
export function BringView() {
  const { niche, notify } = useApp()
  const history = usePlayHistory()
  const { albums } = useLibrary()
  const [plan, setPlan] = useState<Plan>()
  const [error, setError] = useState<string>()
  const [reading, setReading] = useState(false)
  /** 0 to 1 while plays are on their way. */
  const [sent, setSent] = useState<number>()
  const [done, setDone] = useState<number>()
  const [over, setOver] = useState(false)

  async function read(files: File[]) {
    if (!files.length || !history.rows) return
    setReading(true)
    setError(undefined)
    setPlan(undefined)
    setDone(undefined)
    try {
      const got: Brought[] = []
      for (const f of files) {
        const texts = /\.zip$/i.test(f.name) ? await unzipText(f, (name) => HISTORY.test(name)) : [{ name: f.name, text: await f.text() }]
        for (const { name, text } of texts) {
          const b = parseHistory(name, text)
          if (b) got.push(b)
        }
      }
      if (!got.some((b) => b.plays.length)) throw new Error(got.length ? 'no plays in there that count' : 'no listening history in there that this knows')
      const all = got.flatMap((b) => b.plays.map((p) => ({ ...p, via: b.via })))
      const via = new Map(all.map((p) => [p, p.via]))
      const sum = (k: 'short' | 'other') => got.reduce((t, b) => t + b[k], 0)
      setPlan({ plays: onlyNew(all, history.rows).map((p) => ({ ...p, via: via.get(p as (typeof all)[number])! })), found: all.length, short: sum('short'), other: sum('other') })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not read the file')
    } finally {
      setReading(false)
    }
  }

  async function bring() {
    if (!plan) return
    setSent(0)
    setError(undefined)
    let added = 0
    try {
      const { plays } = plan
      for (let i = 0; i < plays.length; ) {
        const { via } = plays[i]!
        let to = i
        while (to < plays.length && to - i < BATCH && plays[to]!.via === via) to++
        added += (await niche.importPlays(via, plays.slice(i, to).map(({ uts, artist, album, track }) => ({ uts, artist, album, track })))).added
        setSent((i = to) / plays.length)
      }
      setPlan(undefined)
      setDone(added)
    } catch (err) {
      setError(`${err instanceof Error ? err.message : 'that did not work'}. what arrived is kept; bring it again for the rest.`)
    } finally {
      setSent(undefined)
      history.reload()
    }
  }

  async function takeOut() {
    try {
      const { removed } = await niche.dropImported()
      history.reload()
      setDone(undefined)
      notify(`took out ${n(removed)} imported ${removed === 1 ? 'play' : 'plays'}`)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'That did not work', 'error')
    }
  }

  const about = useMemo(() => {
    if (!plan?.plays.length || !albums) return undefined
    const here = new Set(albums.map((a) => artistKey(a.artist)))
    const find = albumFinder(albums)
    const { plays } = plan
    return {
      artists: new Set(plays.map((p) => artistKey(p.artist))).size,
      known: plays.filter((p) => here.has(artistKey(p.artist))).length / plays.length,
      missing: missingAlbums(plays, (artist, album) => !!find(artist, album), 12),
      from: [...new Set(plays.map((p) => p.via))].map((v) => NAMES[v]).join(' and '),
    }
  }, [plan, albums])

  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle}>bring your history</h1>
          <p className={lib.pageSub}>what you played on spotify, last.fm or listenbrainz, as if you had played it here</p>
        </div>
      </header>

      <div
        className={cx(lib.importDrop, s.drop)}
        data-over={over || undefined}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), sent === undefined && void read([...e.dataTransfer.files]))}
      >
        <I.Upload />
        <p className={lib.importText}>drop the export here, zip and all. it is read in this browser: only songs, artists, albums and times go to this server.</p>
        <label className={cx('btn', !plan && 'btn-primary', lib.importFile)}>
          <input type="file" multiple accept=".zip,.json,.jsonl,.csv" aria-label="history files" disabled={reading || sent !== undefined || !history.rows} onChange={(e) => (void read([...(e.target.files ?? [])]), (e.target.value = ''))} />
          {reading ? 'reading…' : plan ? 'choose other files' : 'choose files'}
        </label>
      </div>

      {error && (
        <p className={lib.importError} role="alert">
          {error}
        </p>
      )}
      {done !== undefined && (
        <p role="status">
          brought {n(done)} {done === 1 ? 'play' : 'plays'}. <a className={s.link} href="#/stats">stats</a>, <a className={s.link} href="#/wrapped">wrapped</a>, mixes and radio know about them now.
        </p>
      )}

      {plan && (
        <div className={s.plan}>
          {plan.plays.length ? (
            <>
              <p className={s.big} role="status">
                {n(plan.plays.length)} <span>{plan.plays.length === 1 ? 'play' : 'plays'} from {about?.from}</span>
              </p>
              <p className={s.note}>
                {day(plan.plays[0]!.uts)} to {day(plan.plays.at(-1)!.uts)}
                {about && ` · ${plural(about.artists, 'artist')} · ${Math.round(about.known * 100)}% by artists in this library`}
              </p>
            </>
          ) : (
            <p role="status">all {n(plan.found)} of these are here already.</p>
          )}
          <Left plan={plan} />
          {plan.plays.length > 0 &&
            (sent === undefined ? (
              <button className="btn btn-primary" onClick={() => void bring()}>
                bring them
              </button>
            ) : (
              <p className={s.progress} role="status">
                <CharBar value={sent} /> {Math.round(sent * 100)}%
              </p>
            ))}
          {!!about?.missing.length && (
            <section className={s.missing} aria-labelledby="bring-missing">
              <h2 className="section-title" id="bring-missing">
                you played these, and they aren't here
              </h2>
              <ul>
                {about.missing.map((m) => (
                  <li key={m.artist + m.album}>
                    <span>
                      <b>{m.album}</b> {m.artist}
                    </span>
                    <small>{plural(m.plays, 'play')}</small>
                    <a className="btn" href={`#/wishlist?${new URLSearchParams({ artist: m.artist, album: m.album })}`}>
                      <I.Plus /> request
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {!plan && done === undefined && (
        <dl className={s.how}>
          <dt>spotify</dt>
          <dd>
            account page → privacy → download your data: tick <b>extended streaming history</b>, which goes back to the start. the zip can take up to 30 days to arrive.
          </dd>
          <dt>last.fm</dt>
          <dd>any tool that exports your scrobbles as csv or json, with the artist, album, track and date.</dd>
          <dt>listenbrainz</dt>
          <dd>settings → export data.</dd>
        </dl>
      )}

      {!!history.imported && sent === undefined && <TakeOut count={history.imported} onTake={takeOut} />}
    </section>
  )
}

function Left({ plan }: { plan: Plan }) {
  const twice = plan.found - plan.plays.length
  const parts = [plan.short && `${n(plan.short)} under 30 seconds`, plan.other && `${n(plan.other)} without a song, like podcasts`, plan.plays.length && twice && `${n(twice)} here already or listed twice`].filter(Boolean)
  return parts.length ? <p className={s.note}>left out: {parts.join(', ')}.</p> : null
}

/** Asks once more in place. */
function TakeOut({ count, onTake }: { count: number; onTake: () => Promise<void> }) {
  const [sure, setSure] = useState(false)
  return (
    <p className={s.out}>
      <span>{n(count)} of your plays were brought here.</span>
      {sure ? (
        <>
          <button className="btn" onClick={() => (setSure(false), void onTake())}>
            yes, take them out
          </button>
          <button className="btn" onClick={() => setSure(false)}>
            keep them
          </button>
        </>
      ) : (
        <button className="btn" onClick={() => setSure(true)}>
          take them out
        </button>
      )}
    </p>
  )
}
