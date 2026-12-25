import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { seriesColors } from '../lib/theme'
import { cx } from '../lib/format'
import type { Granularity } from '../lib/stats'
import s from './Lastfm.module.css'

export interface Series {
  name: string
  /** Shorter text for labels and the legend (the title without its artist). */
  label: string
  data: number[]
}

const H = 240
const PAD = { top: 12, bottom: 24, left: 36 }
const GUTTER = 150 // right-edge labels, on wide charts only

/** The cover theme's accent and background as hex, following theme changes. */
export function useThemeColors(): { accent: string; bg: string } {
  const read = () => {
    const root = document.documentElement
    const get = (name: string) => toHex(root.style.getPropertyValue(name) || getComputedStyle(root).getPropertyValue(name))
    return { accent: get('--accent'), bg: get('--bg') }
  }
  const [colors, setColors] = useState(read)
  useEffect(() => {
    // applyTheme writes the tokens as inline styles on <html>.
    const obs = new MutationObserver(() => setColors((c) => ((n) => (n.accent === c.accent && n.bg === c.bg ? c : n))(read())))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => obs.disconnect()
  }, [])
  return colors
}

/** "#abc123" stays; "rgb(1, 2, 3)" (a registered colour property, computed) becomes hex. */
function toHex(v: string): string {
  const t = v.trim()
  if (/^#[0-9a-f]{6}$/i.test(t)) return t.toLowerCase()
  const n = t.match(/[\d.]+/g)?.slice(0, 3).map((x) => Math.round(Number(x)))
  return n?.length === 3 ? '#' + n.map((x) => x.toString(16).padStart(2, '0')).join('') : '#000000'
}

const periodLabel = (uts: number, g: Granularity) =>
  new Date(uts * 1000).toLocaleDateString(undefined, g === 'month' ? { year: 'numeric', month: 'short' } : { year: 'numeric', month: 'short', day: 'numeric' })

/**
 * A stacked area chart in plain SVG (no chart library). Hover or tap shows a
 * rule and a tooltip, the legend isolates a series, dragging across zooms (double click resets),
 * and ← → move between periods when the chart is focused. Names come from Last.fm, so they are
 * only ever rendered as text nodes, never as HTML.
 */
export function StackedChart({ starts, series, granularity, title }: { starts: number[]; series: Series[]; granularity: Granularity; title: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [zoom, setZoom] = useState<[number, number]>()
  const [hover, setHover] = useState<number>()
  // The tooltip is read out when keys move it, not on every mouse move.
  const [keyed, setKeyed] = useState(false)
  const [only, setOnly] = useState<string>()
  const [drag, setDrag] = useState<[number, number]>()
  const theme = useThemeColors()
  const colors = useMemo(() => seriesColors(theme.accent, theme.bg, Math.max(1, series.length)), [theme.accent, theme.bg, series.length])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const obs = new ResizeObserver(([e]) => e && setWidth(Math.max(240, Math.round(e.contentRect.width))))
    obs.observe(el)
    return () => obs.disconnect()
  }, [])
  // New data (another period or dimension) resets the view.
  useEffect(() => {
    setZoom(undefined)
    setHover(undefined)
    setOnly(undefined)
  }, [starts, series])

  const [z0, z1] = zoom ?? [0, starts.length - 1]
  const count = z1 - z0 + 1
  const shown = series.map((x, i) => ({ ...x, color: colors[i % colors.length]!, on: !only || only === x.name }))
  const visible = shown.filter((x) => x.on)
  const labels = width >= 560
  const plotW = width - PAD.left - (labels ? GUTTER : 8)
  const x = (i: number) => PAD.left + (count === 1 ? plotW / 2 : ((i - z0) / (count - 1)) * plotW)
  const index = (px: number) => Math.max(z0, Math.min(z1, Math.round(z0 + ((px - PAD.left) / plotW) * (count - 1))))
  // Running totals per period, bottom series first.
  const stacks = useMemo(() => {
    const acc = new Array<number>(starts.length).fill(0)
    return visible.map((v) => v.data.map((d, i) => (acc[i]! += d)))
  }, [starts, series, only])
  let max = 1
  for (let i = z0; i <= z1; i++) max = Math.max(max, stacks.at(-1)?.[i] ?? 0)
  const y = (v: number) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom)

  const area = (j: number) => {
    const top: string[] = []
    const bottom: string[] = []
    for (let i = z0; i <= z1; i++) {
      top.push(`${x(i).toFixed(1)},${y(stacks[j]![i]!).toFixed(1)}`)
      bottom.unshift(`${x(i).toFixed(1)},${y(j ? stacks[j - 1]![i]! : 0).toFixed(1)}`)
    }
    if (count === 1) {
      const [t, b] = [top[0]!.split(',')[1], bottom[0]!.split(',')[1]]
      return `M${PAD.left},${t}H${PAD.left + plotW}V${b}H${PAD.left}Z`
    }
    return `M${top.join('L')}L${bottom.join('L')}Z`
  }

  // Right-edge labels: at the middle of each band's last value, where the band is tall enough and they don't collide.
  const edge: Array<{ name: string; label: string; y: number; color: string }> = []
  if (labels)
    visible.forEach((v, j) => {
      const hi = stacks[j]![z1]!
      const lo = j ? stacks[j - 1]![z1]! : 0
      if (y(lo) - y(hi) < 10) return
      const mid = (y(hi) + y(lo)) / 2
      if (edge.some((e) => Math.abs(e.y - mid) < 13)) return
      edge.push({ name: v.name, label: v.label, y: mid, color: v.color })
    })

  function pointerX(e: PointerEvent) {
    return e.clientX - (e.currentTarget as SVGSVGElement).getBoundingClientRect().left
  }
  function onMove(e: PointerEvent) {
    const i = index(pointerX(e))
    setHover(i)
    setKeyed(false)
    if (drag) setDrag([drag[0], i])
  }
  function onDown(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const i = index(pointerX(e))
    setHover(i)
    if (e.pointerType === 'mouse') setDrag([i, i])
  }
  function onUp() {
    if (drag && Math.abs(drag[1] - drag[0]) >= 1) setZoom([Math.min(...drag), Math.max(...drag)])
    setDrag(undefined)
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      setKeyed(true)
      setHover((h) => Math.max(z0, Math.min(z1, (h ?? (e.key === 'ArrowLeft' ? z1 + 1 : z0 - 1)) + (e.key === 'ArrowLeft' ? -1 : 1))))
    } else if (e.key === 'Escape') setHover(undefined)
    else return
    e.preventDefault() // keeps the global seek shortcuts out of it
  }

  const total = series.reduce((n, v) => n + v.data.reduce((a, b) => a + b, 0), 0)
  const summary = `${title}: ${series.length} series over ${starts.length} ${granularity}s from ${starts[0] ? periodLabel(starts[0], granularity) : ''} to ${starts.at(-1) ? periodLabel(starts.at(-1)!, granularity) : ''}, ${total} scrobbles. Top: ${series[0]?.label ?? 'none'}.`
  const tip = hover !== undefined && hover >= z0 && hover <= z1 ? hover : undefined
  const ticks = count > 1 ? [z0, Math.round(z0 + (count - 1) / 2), z1].filter((v, i, a) => a.indexOf(v) === i) : [z0]

  return (
    <div className={s.chart} ref={box}>
      <div className={s.legend} role="group" aria-label="Isolate a series">
        {shown.map((v) => (
          <button key={v.name} aria-pressed={only === v.name} className={cx(!v.on && s.legendOff)} onClick={() => setOnly((o) => (o === v.name ? undefined : v.name))}>
            <span className={s.swatch} style={{ background: v.color }} aria-hidden />
            {v.label}
          </button>
        ))}
        {zoom && (
          <button className={cx('btn', s.resetZoom)} onClick={() => setZoom(undefined)}>
            reset zoom
          </button>
        )}
      </div>
      <svg
        width={width}
        height={H}
        role="img"
        aria-label={summary}
        tabIndex={0}
        className={s.svg}
        onPointerMove={onMove}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerLeave={() => (setHover(undefined), setDrag(undefined))}
        onDoubleClick={() => setZoom(undefined)}
        onKeyDown={onKey}
        onBlur={() => setHover(undefined)}
      >
        {/* Faint rules at the top and the middle, so a height reads as a number. */}
        {(max >= 4 ? [max, Math.round(max / 2)] : [max]).map((v) => (
          <line key={v} x1={PAD.left} x2={PAD.left + plotW} y1={y(v)} y2={y(v)} className={s.gridLine} />
        ))}
        <line x1={PAD.left} x2={PAD.left + plotW} y1={y(0)} y2={y(0)} className={s.axis} />
        <text x={PAD.left - 6} y={y(max) + 4} textAnchor="end" className={s.tick}>
          {max}
        </text>
        {max >= 4 && (
          <text x={PAD.left - 6} y={y(Math.round(max / 2)) + 4} textAnchor="end" className={s.tick}>
            {Math.round(max / 2)}
          </text>
        )}
        <text x={PAD.left - 6} y={y(0)} textAnchor="end" className={s.tick}>
          0
        </text>
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor={i === z0 && count > 1 ? 'start' : i === z1 && count > 1 ? 'end' : 'middle'} className={s.tick}>
            {periodLabel(starts[i]!, granularity)}
          </text>
        ))}
        {visible.map((v, j) => (
          <path key={v.name} d={area(j)} fill={v.color} stroke={theme.bg} strokeWidth={0.75} />
        ))}
        {edge.map((e) => (
          <text key={e.name} x={PAD.left + plotW + 8} y={e.y + 4} className={s.edgeLabel}>
            <tspan fill={e.color}>■ </tspan>
            {e.label.length > 18 ? e.label.slice(0, 17) + '…' : e.label}
          </text>
        ))}
        {drag && drag[0] !== drag[1] && (
          <rect x={Math.min(x(drag[0]), x(drag[1]))} width={Math.abs(x(drag[1]) - x(drag[0]))} y={PAD.top} height={H - PAD.top - PAD.bottom} className={s.brush} />
        )}
        {tip !== undefined && <line x1={x(tip)} x2={x(tip)} y1={PAD.top} y2={y(0)} className={s.rule} />}
      </svg>
      <div aria-live={keyed ? 'polite' : 'off'}>
        {tip !== undefined && (
          <div className={s.tooltip} style={{ left: Math.min(x(tip) + 12, width - 220) }}>
            <strong>{periodLabel(starts[tip]!, granularity)}</strong>
            {visible
              .map((v) => ({ ...v, n: v.data[tip] ?? 0 }))
              .filter((v) => v.n > 0)
              .sort((a, b) => b.n - a.n)
              .map((v) => (
                <span key={v.name}>
                  <span className={s.swatch} style={{ background: v.color }} aria-hidden />
                  {v.label} <span className={s.num}>{v.n}</span>
                </span>
              ))}
          </div>
        )}
      </div>
      {/* A table ignores width, so the clipped box is a wrapper; the table alone widened the page. */}
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">period</th>
              {series.map((v) => (
                <th key={v.name} scope="col">
                  {v.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {starts.map((t, i) => (
              <tr key={t}>
                <th scope="row">{periodLabel(t, granularity)}</th>
                {series.map((v) => (
                  <td key={v.name}>{v.data[i]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** A small line of the last hour (the perf tab), in the same plain SVG. Gaps (null) break the line. */
export function Sparkline({ values, label, width = 180, height = 36 }: { values: Array<number | null>; label: string; width?: number; height?: number }) {
  const nums = values.filter((v): v is number => v !== null)
  const max = Math.max(...nums, 0) || 1
  const min = Math.min(...nums, max)
  const x = (i: number) => (values.length < 2 ? width / 2 : (i / (values.length - 1)) * width)
  const y = (v: number) => 2 + (1 - (v - min) / (max - min || 1)) * (height - 4)
  let d = ''
  values.forEach((v, i) => {
    if (v === null) return
    d += `${i && values[i - 1] !== null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
  })
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label} className={s.spark}>
      <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className={s.axis} />
      <path d={d} className={s.sparkLine} />
    </svg>
  )
}
