// Dev-only #/debug/theme: every library cover next to the theme it produces, with
// the numbers used to tune lib/theme.ts. Not routed in production builds.
import { useEffect, useState } from 'react'
import { useApp } from '../AppContext'
import { useLibrary } from '../lib/library'
import { backgroundFit, coverPixels, palette, themeFromPixels, type Swatch, type Theme } from '../lib/theme'
import { Cover, coverPx, GRID_COVER } from '../components/Cover'
import s from '../components/Library.module.css'

interface Row {
  id: string
  name: string
  coverArt?: string
  main?: Swatch
  theme: Theme | null
  fit?: { dE: number; chroma: number | null }
}

const pct = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(1)}%` : '–')
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)

export function ThemeDebugView() {
  const { client } = useApp()
  const { albums } = useLibrary()
  const [rows, setRows] = useState<Row[]>([])

  useEffect(() => {
    if (!albums) return
    let live = true
    const queue = [...albums]
    const done: Row[] = []
    // A few covers at a time, so the page fills in without flooding Navidrome.
    const worker = async () => {
      for (let a = queue.shift(); a && live; a = queue.shift()) {
        const url = client.coverArtUrl(a.coverArt, coverPx(GRID_COVER))
        const px = url ? await coverPixels(url).catch(() => null) : null
        const main = px ? palette(px)[0] : undefined
        const theme = px && themeFromPixels(px)
        done.push({ id: a.id, name: a.name, coverArt: a.coverArt, main, theme, fit: main && theme ? backgroundFit(main.lch, theme) : undefined })
        if (live) setRows([...done])
      }
    }
    void Promise.all(Array.from({ length: 4 }, worker))
    return () => {
      live = false
    }
  }, [albums, client])

  const fits = rows.flatMap((r) => (r.fit ? [r.fit] : []))
  const chroma = fits.flatMap((f) => (f.chroma === null ? [] : [f.chroma]))
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>debug: theme</h1>
        <p className={s.faint}>
          {rows.length}/{albums?.length ?? '…'} covers · default-theme fallbacks {pct(rows.filter((r) => !r.theme).length, rows.length)} (target &lt; 2%) · mean ΔE{' '}
          {avg(fits.map((f) => f.dE)).toFixed(3)}, ≤ 0.05 for {pct(fits.filter((f) => f.dE <= 0.05).length, fits.length)} (target ≥ 90%) · mean chroma kept{' '}
          {avg(chroma).toFixed(2)}, ≥ 0.85 for {pct(chroma.filter((c) => c >= 0.85).length, chroma.length)} · collapsed tiers{' '}
          {rows.filter((r) => r.theme && r.theme.muted === r.theme.text).length}
        </p>
      </header>
      <ul className={s.rows}>
        {rows.map((r) => (
          <li key={r.id} className={s.row} style={{ gridTemplateColumns: '64px repeat(3, minmax(0, 1fr))' }}>
            <Cover id={r.coverArt} size={64} className={s.rowArt} />
            {r.theme ? (
              <>
                <div style={{ background: r.theme.bg, color: r.theme.text, padding: 8 }}>
                  <b style={{ color: r.theme.accent }}>{r.name}</b>
                  <br />
                  text <span style={{ color: r.theme.muted }}>muted</span> <span style={{ color: r.theme.faint }}>faint</span>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  {[r.theme.bg, r.theme.surface2, r.theme.accent, r.theme.accentLine, r.theme.accentSurface].map((c, i) => (
                    <span key={i} title={c} style={{ width: 28, height: 28, background: c }} />
                  ))}
                </div>
              </>
            ) : (
              <span className={s.faint} style={{ gridColumn: 'span 2' }}>
                default theme
              </span>
            )}
            <span className={s.faint}>
              {r.main && `main ${(r.main.share * 100).toFixed(0)}% L${r.main.lch.L.toFixed(2)} C${r.main.lch.C.toFixed(2)}`}
              {r.fit && ` · ΔE ${r.fit.dE.toFixed(3)}${r.fit.chroma === null ? '' : ` · C ${r.fit.chroma.toFixed(2)}`}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
