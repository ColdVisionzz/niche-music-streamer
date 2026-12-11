// Wrapped as an image: the summary card drawn to a 1080×1350 PNG with Canvas 2D, in the
// page font and the card's own colours, to save or send. Only glyphs the JetBrains Mono subsets have:
// the clock's bars are rectangles, not block characters.

export interface WrappedImage {
  year: number
  facts: Array<[value: string, label: string]>
  tops: Array<{ label: string; title: string; by?: string; cover?: string }>
  five: Array<{ name: string; plays: string }>
  /** Plays per hour, 0–23, and the busiest one. */
  hours: number[]
  peakHour: number
  clockLine: string
}

const W = 1080
const H = 1350
const PAD = 72
const FONT = '"JetBrains Mono", ui-monospace, monospace'
const font = (px: number, bold = false) => `${bold ? 700 : 400} ${px}px ${FONT}`

/** `text` cut to fit `max` px with an ellipsis, by the given measure; as is when it fits. */
export function fitText(text: string, max: number, measure: (s: string) => number): string {
  if (measure(text) <= max) return text
  const chars = [...text]
  let lo = 0
  let hi = chars.length
  // The longest prefix that still fits with "…" after it.
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (measure(chars.slice(0, mid).join('').trimEnd() + '…') <= max) lo = mid
    else hi = mid - 1
  }
  return lo ? chars.slice(0, lo).join('').trimEnd() + '…' : ''
}

/** A font size no bigger than `size` at which `text` fits `max` px, for a measure taken at `size`. */
export const sizeToFit = (size: number, width: number, max: number) => (width > max ? Math.floor((size * max) / width) : size)

/** Loads a same-origin cover for drawing; undefined when it fails, so a block is drawn instead. */
async function image(url: string | undefined) {
  if (!url) return undefined
  const img = new Image()
  img.src = url
  try {
    await img.decode()
    return img
  } catch {
    return undefined
  }
}

/** Draws the summary in `card`'s computed colours and returns the PNG. */
export async function wrappedImage(data: WrappedImage, card: Element): Promise<Blob> {
  const css = getComputedStyle(card)
  const c = (name: string) => css.getPropertyValue(name).trim()
  const bg = c('--bg')
  const text = c('--text')
  const muted = c('--muted')
  const faint = c('--faint')
  const accent = c('--accent')
  const accentLine = c('--accent-line')

  // Fontsource splits the font by unicode range; ask for every subset the text needs.
  const all = JSON.stringify(data)
  await Promise.all([document.fonts.load(font(48), all), document.fonts.load(font(48, true), all)])
  const covers = await Promise.all(data.tops.map((t) => image(t.cover)))

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  const measure = (s: string) => ctx.measureText(s).width
  const write = (s: string, x: number, y: number, px: number, color: string, opts: { bold?: boolean; max?: number; align?: CanvasTextAlign } = {}) => {
    ctx.font = font(px, opts.bold)
    ctx.fillStyle = color
    ctx.textAlign = opts.align ?? 'left'
    ctx.fillText(opts.max ? fitText(s, opts.max, measure) : s, x, y)
    return measure(s)
  }
  const inner = W - 2 * PAD
  // The card's --line: the text at 14 %.
  const rule = (y: number, x = PAD, width = inner) => {
    ctx.globalAlpha = 0.14
    ctx.fillStyle = text
    ctx.fillRect(x, y, width, 2)
    ctx.globalAlpha = 1
  }

  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = accentLine
  ctx.lineWidth = 4
  ctx.strokeRect(2, 2, W - 4, H - 4)
  ctx.textBaseline = 'alphabetic'

  // > your 2026, wrapped
  const gt = write('> ', PAD, 126, 34, accent)
  write(`your ${data.year}, wrapped`, PAD + gt, 126, 34, text)

  // The year, big.
  ctx.font = font(220, true)
  ctx.letterSpacing = '-12px'
  const yearW = write(String(data.year), PAD - 6, 330, 220, accent, { bold: true })
  ctx.letterSpacing = '0px'
  write('wrapped', PAD + yearW + 12, 330, 40, muted)

  // Six facts, three to a row.
  const col = inner / 3
  let y = 372
  rule(y)
  data.facts.forEach(([value, label], i) => {
    const x = PAD + (i % 3) * col
    const top = y + Math.floor(i / 3) * 120
    ctx.font = font(64, true)
    const px = sizeToFit(64, measure(value), col - 24)
    write(value, x, top + 70, px, accent, { bold: true })
    write(label, x, top + 102, 22, muted, { max: col - 24 })
    if (i % 3 === 2) rule(top + 120)
  })

  // Top artist, album and song, each over its cover.
  y += 2 * 120 + 36
  const gap = 36
  const cell = (inner - 2 * gap) / 3
  const art = 160
  data.tops.forEach((t, i) => {
    const x = PAD + i * (cell + gap)
    const img = covers[i]
    ctx.fillStyle = img ? bg : accentLine
    ctx.fillRect(x, y, art, art)
    if (img) ctx.drawImage(img, x, y, art, art)
    write(`top ${t.label}`, x, y + art + 38, 22, muted)
    write(t.title, x, y + art + 76, 30, text, { bold: true, max: cell })
    if (t.by) write(t.by, x, y + art + 108, 22, faint, { max: cell })
  })

  // Top five on the left, the listening clock on the right.
  y += art + 160
  const half = (inner - 48) / 2
  write('# top 5 artists', PAD, y, 22, faint)
  data.five.forEach((a, i) => {
    const row = y + 50 + i * 42
    const n = write(`${i + 1} `, PAD, row, 26, faint)
    const count = write(a.plays, PAD + half, row, 26, muted, { align: 'right' })
    write(a.name, PAD + n, row, 26, text, { max: half - n - count - 16 })
  })

  const cx = PAD + half + 48
  write('# your clock', cx, y, 22, faint)
  const barTop = y + 26
  const barH = 140
  const step = half / 24
  const max = Math.max(1, ...data.hours)
  data.hours.forEach((n, h) => {
    if (!n) return
    // In eighths, like the card's bars.
    const tall = (Math.min(8, Math.floor((n / max) * 8) + 1) / 8) * barH
    ctx.fillStyle = h === data.peakHour ? text : h >= 22 || h < 8 ? accent : accentLine
    ctx.fillRect(cx + h * step + 1, barTop + barH - tall, step - 3, tall)
  })
  rule(barTop + barH, cx, half)
  ;['00', '06', '12', '18', '23'].forEach((t, i) => {
    const h = [0, 6, 12, 18, 23][i]!
    write(t, cx + h * step + (h === 23 ? step : 0), barTop + barH + 30, 20, faint, { align: h === 23 ? 'right' : 'left' })
  })
  write(data.clockLine, cx, barTop + barH + 62, 18, muted, { max: half })

  // Footer.
  rule(H - 112)
  const f = write('> ', PAD, H - 60, 24, accent)
  write('niche music streamer', PAD + f, H - 60, 24, faint)

  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error('the image couldn’t be made')
  return blob
}

/** Shares the PNG on phones that can share files; elsewhere (or when the share is refused) downloads it. */
export async function saveImage(blob: Blob, name: string) {
  const file = new File([blob], name, { type: 'image/png' })
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] })
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      // NotAllowedError: the tap's activation ran out while drawing (iOS); fall through to a download.
      if ((err as Error).name !== 'NotAllowedError') throw err
    }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
