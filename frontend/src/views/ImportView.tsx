import { useState } from 'react'
import { useApp } from '../AppContext'
import { useIsAdmin } from '../lib/admin'
import { useLibrary } from '../lib/library'
import { ratingsStore, useRatings } from '../lib/ratings'
import { snapshotOf } from '../lib/albumState'
import { parseRym, planImport, type ImportPlan, type RymEntry } from '../lib/rym'
import { starGlyphs } from '../lib/ratings'
import { href } from '../lib/router'
import { cx } from '../lib/format'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

const line = (e: RymEntry) => `${e.artist} — ${e.title}`

/** RYM ratings import: pick the export, check the preview, then write one batch. The ratings are everyone's, so an admin's to write. */
export function ImportView() {
  if (useIsAdmin() === false)
    return (
      <section>
        <header className={s.pageHead}>
          <h1 className={s.pageTitle}>import ratings</h1>
        </header>
        <p>admins only.</p>
      </section>
    )
  return <Import />
}

function Import() {
  const { niche, notify } = useApp()
  const library = useLibrary()
  const ratings = useRatings()
  const [plan, setPlan] = useState<ImportPlan & { total: number }>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string>()
  const [file, setFile] = useState<string>()

  async function pick(file: File | undefined) {
    if (!file || !library.albums) return
    setFile(file.name)
    setError(undefined)
    setDone(undefined)
    try {
      const entries = parseRym(await file.text())
      setPlan({ ...planImport(entries, library.albums, ratings.albums ?? {}), total: entries.length })
    } catch (err) {
      setPlan(undefined)
      setError(err instanceof Error ? err.message : 'could not read the file')
    }
  }

  async function apply() {
    if (!plan) return
    setBusy(true)
    try {
      const res = await niche.setRatings(plan.assign.map((a) => ({ albumId: a.album.id, rating: a.rating, ...snapshotOf(a.album) })))
      await ratingsStore.load(niche)
      setDone(`imported ${res.applied} ratings. the previous ones were saved as ${res.backup} in data/niche.`)
      setPlan(undefined)
    } catch (err) {
      notify(err instanceof Error ? `import failed: ${err.message}` : 'import failed', 'error')
    } finally {
      setBusy(false)
    }
  }

  if (!library.albums || !ratings.albums) return <Status error={library.error ?? ratings.error} loading onRetry={() => (library.error && library.retry(), ratings.error && ratings.retry())} />
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>import ratings</h1>
      </header>
      {/* The native file input, hidden but focusable inside its label: the label is the button. */}
      <div className={s.importDrop}>
        <I.Upload />
        <p className={s.importText}>
          pick a rateyourmusic export (json: <code>artist</code>, <code>title</code>, <code>rating</code> from 0.5 to 5). nothing is saved until you confirm the preview.
        </p>
        <label className={cx('btn', !plan && 'btn-primary', s.importFile)}>
          <input type="file" accept=".json,application/json" aria-label="RYM export file" onChange={(e) => pick(e.target.files?.[0])} />
          {file ? 'choose another file' : 'choose a file'}
        </label>
        {file && <span className={s.faint}>{file}</span>}
      </div>
      {error && (
        <p className={s.importError} role="alert">
          {error}
        </p>
      )}
      {done && <p role="status">{done}</p>}
      {plan && (
        <div className={s.importPlan}>
          <p role="status">
            {plan.total} entries: <strong>{plan.assign.length} albums matched</strong>, {plan.unmatched.length} unmatched
            {plan.singles.length ? `, ${plan.singles.length} skipped (single)` : ''}
            {plan.overwrites.length ? `, ${plan.overwrites.length} existing ratings change` : ''}.
          </p>
          <button className="btn btn-primary" disabled={busy || !plan.assign.length} onClick={apply}>
            {busy ? 'importing…' : `import ${plan.assign.length} ratings`}
          </button>
          {plan.byTitleOnly.length > 0 && (
            <ImportList title={`matched on the title alone (${plan.byTitleOnly.length}), check these`} items={plan.byTitleOnly.map((x) => [line(x.entry), x.album.id, `${x.album.artist} — ${x.album.name}`])} />
          )}
          {plan.overwrites.length > 0 && (
            <ImportList title={`ratings that change (${plan.overwrites.length})`} items={plan.overwrites.map((o) => [`${starGlyphs(o.from)} → ${starGlyphs(o.to)}`, o.album.id, `${o.album.artist} — ${o.album.name}`])} />
          )}
          {plan.conflicts.length > 0 && (
            <ImportList title={`several entries for one album (${plan.conflicts.length}), the first wins`} items={plan.conflicts.map((c) => [c.entries.map(line).join(' | '), c.album.id, `${c.album.artist} — ${c.album.name}`])} />
          )}
          {plan.singles.length > 0 && (
            <ImportList title={`skipped: single (${plan.singles.length}), only releases with 2 or more tracks take a rating`} items={plan.singles.map((x) => [line(x.entry), x.album.id, `${x.album.artist} — ${x.album.name}`])} />
          )}
          {plan.unmatched.length > 0 && (
            <>
              <h2 className={cx('section-title', s.importHead)}>not in the library, or named too differently ({plan.unmatched.length}); rate these on the album page</h2>
              <ul className={s.importList}>
                {plan.unmatched.map((e, i) => (
                  <li key={i}>
                    {starGlyphs(e.rating)} {line(e)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  )
}

function ImportList({ title, items }: { title: string; items: Array<[string, string, string]> }) {
  return (
    <>
      <h2 className={cx('section-title', s.importHead)}>{title}</h2>
      <ul className={s.importList}>
        {items.map(([left, id, right], i) => (
          <li key={i}>
            {left} <span className={s.faint}>→</span> <a href={href('album', id)}>{right}</a>
          </li>
        ))}
      </ul>
    </>
  )
}
