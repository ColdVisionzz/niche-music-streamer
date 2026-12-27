// Wrapped as an image: a poster of the year, 1080×1920 (a phone's story), drawn with Canvas 2D in the
// page font and the last card's own colours, to save or send.
import { desktopApp } from './desktop'
import { native } from './native'

export interface WrappedImage {
  year: number
  facts: Array<[value: string, label: string]>
  /** Up to five, thrown over the top. */
  covers: string[]
  artists: string[]
  albums: string[]
}

const W = 1080
const H = 1920
const PAD = 64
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

/** Draws the poster in `card`'s computed colours and returns the PNG. */
export async function wrappedImage(data: WrappedImage, card: Element): Promise<Blob> {
  const css = getComputedStyle(card)
  const c = (name: string) => css.getPropertyValue(name).trim()
  const ground = c('--accent')
  const ink = c('--on-accent')

  // Fontsource splits the font by unicode range; ask for every subset the text needs.
  // Without it the poster is still worth having, in the system's monospace.
  const all = JSON.stringify(data)
  const [covers] = await Promise.all([Promise.all(data.covers.map(image)), ...[false, true].map((bold) => document.fonts.load(font(48, bold), all).catch(() => {}))])

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  const measure = (s: string) => ctx.measureText(s).width
  const write = (s: string, x: number, y: number, px: number, opts: { bold?: boolean; max?: number; color?: string } = {}) => {
    ctx.font = font(px, opts.bold)
    ctx.fillStyle = opts.color ?? ink
    ctx.fillText(opts.max ? fitText(s, opts.max, measure) : s, x, y)
    return measure(s)
  }
  const inner = W - 2 * PAD

  ctx.fillStyle = ground
  ctx.fillRect(0, 0, W, H)
  // Rays from behind the covers.
  ctx.fillStyle = ink
  ctx.globalAlpha = 0.12
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * 2 * Math.PI
    ctx.beginPath()
    ctx.moveTo(W / 2, 470)
    ctx.lineTo(W / 2 + 2400 * Math.cos(a), 470 + 2400 * Math.sin(a))
    ctx.lineTo(W / 2 + 2400 * Math.cos(a + 0.18), 470 + 2400 * Math.sin(a + 0.18))
    ctx.fill()
  }
  ctx.globalAlpha = 1

  // The covers, cut out: a thick edge and a hard shadow. The first last, on top.
  const spots: Array<[x: number, y: number, size: number, tilt: number]> = [
    [540, 440, 470, -4],
    [230, 300, 330, -9],
    [860, 290, 340, 7],
    [220, 660, 320, 6],
    [870, 670, 330, -7],
  ]
  for (let i = Math.min(covers.length, spots.length) - 1; i >= 0; i--) {
    const [x, y, size, tilt] = spots[i]!
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate((tilt * Math.PI) / 180)
    ctx.fillStyle = ink
    ctx.fillRect(-size / 2 + 6, -size / 2 + 6, size + 14, size + 14)
    ctx.fillRect(-size / 2 - 8, -size / 2 - 8, size + 16, size + 16)
    ctx.fillStyle = ground
    ctx.fillRect(-size / 2, -size / 2, size, size)
    if (covers[i]) ctx.drawImage(covers[i]!, -size / 2, -size / 2, size, size)
    ctx.restore()
  }

  // The year, echoed upward in outline.
  ctx.font = font(430, true)
  ctx.letterSpacing = '-26px'
  const year = String(data.year)
  const px = sizeToFit(430, measure(year) - 26, inner)
  ctx.font = font(px, true)
  ctx.lineJoin = 'round'
  for (let i = 3; i >= 0; i--) {
    ctx.strokeStyle = ink
    ctx.lineWidth = 7
    ctx.fillStyle = i ? ground : ink
    if (i) ctx.strokeText(year, PAD - 14, 1180 - i * 52)
    ctx.fillText(year, PAD - 14, 1180 - i * 52)
  }
  ctx.letterSpacing = '0px'

  // Two lists side by side.
  const col = (inner - 40) / 2
  const list = (title: string, names: string[], x: number) => {
    ctx.font = font(28, true)
    ctx.fillStyle = ink
    ctx.fillRect(x, 1236, measure(title) + 28, 46)
    write(title, x + 14, 1269, 28, { bold: true, color: ground })
    names.slice(0, 5).forEach((name, i) => {
      const n = write(`${i + 1} `, x, 1340 + i * 54, 34)
      write(name, x + n, 1340 + i * 54, 34, { bold: true, max: col - n })
    })
  }
  list('top artists', data.artists, PAD)
  list('top albums', data.albums, PAD + col + 40)

  // Four facts, two to a row.
  ctx.fillStyle = ink
  ctx.fillRect(PAD, 1596, inner, 6)
  data.facts.forEach(([value, label], i) => {
    const x = PAD + (i % 2) * (col + 40)
    const y = 1634 + Math.floor(i / 2) * 104
    write(label, x, y, 24)
    ctx.font = font(58, true)
    write(value, x, y + 54, sizeToFit(58, measure(value), col), { bold: true })
  })

  write('> niche music streamer', PAD, H - 40, 26, { bold: true })

  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error('the image couldn’t be made')
  return blob
}

/** Shares the PNG on phones that can share files; elsewhere (or when the share is refused) downloads it. */
export async function saveImage(blob: Blob, name: string) {
  const file = new File([blob], name, { type: 'image/png' })
  if (((native && !desktopApp) || matchMedia('(pointer: coarse)').matches) && navigator.canShare?.({ files: [file] })) {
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
