import { useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import { Status } from '../components/Status'
import { copy } from '../components/TrackActions'
import { plural } from '../lib/format'
import { useLibrary } from '../lib/library'
import { href } from '../lib/router'
import { useAllSongs } from '../lib/songs'
import { listOf, tidy, type Check, type Found } from '../lib/tidy'
import s from './Tidy.module.css'

const FEW = 12

/** The library check: what looks wrong with the tags, to put right in a tag editor. */
export function TidyView() {
  const library = useLibrary()
  const all = useAllSongs()
  const { albums } = library
  const { songs } = all
  const checks = useMemo(() => (albums && songs ? tidy(albums, songs) : undefined), [albums, songs])
  const some = checks?.filter((c) => c.found.length)
  const clear = checks?.filter((c) => !c.found.length)
  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle}>library check</h1>
          <p className={lib.pageSub}>{checks ? `${plural(albums!.length, 'album')} and ${plural(songs!.length, 'song')} looked at. nothing here changes a file: put it right in a tag editor, then rescan` : '\u00a0'}</p>
        </div>
      </header>
      {some?.map((c) => <Section key={c.id} check={c} />)}
      {clear && clear.length > 0 && (
        <ul className={s.clear} aria-label="Nothing found">
          {clear.map((c) => (
            <li key={c.id}>
              <I.Check /> {c.title}: none
            </li>
          ))}
        </ul>
      )}
      <Status error={checks ? undefined : (library.error ?? all.error)} loading={!checks && !library.error && !all.error} onRetry={() => (library.error && library.retry(), all.error && all.retry())} />
    </section>
  )
}

const linkOf = (x: Found['of'][number]) => (x.kind === 'genre' ? `${href('albums')}?${new URLSearchParams({ genre: x.name })}` : x.id && href(x.kind, x.id))

function Section({ check: c }: { check: Check }) {
  const { notify } = useApp()
  const [open, setOpen] = useState(false)
  const shown = open ? c.found : c.found.slice(0, FEW)
  return (
    <section className={s.check} aria-labelledby={`tidy-${c.id}`}>
      <div className={s.head}>
        <h2 className="section-title" id={`tidy-${c.id}`}>
          {c.title} <span className={s.count}>{c.found.length.toLocaleString()}</span>
        </h2>
        <button className="link-button" onClick={async () => notify((await copy(listOf(c))) ? `copied ${plural(c.found.length, 'line')}` : 'couldn’t copy the list')}>
          copy list
        </button>
      </div>
      <p className={s.why}>{c.why}</p>
      <ul className={s.rows}>
        {shown.map((f, i) => (
          <li key={i}>
            <span className={s.name}>
              {f.of.map((x, k) => (
                <span key={k}>
                  {k > 0 && <span className={s.faint}> / </span>}
                  <a href={linkOf(x)}>{x.name}</a>
                </span>
              ))}
              {f.by && <span className={s.by}> {f.by}</span>}
            </span>
            <span className={s.what}>{f.what}</span>
          </li>
        ))}
      </ul>
      {c.found.length > FEW && (
        <button className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'fewer' : `all ${c.found.length.toLocaleString()}`}
        </button>
      )}
    </section>
  )
}
