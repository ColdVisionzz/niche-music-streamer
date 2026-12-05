import { clamp } from './spring'

/** Where the blob is and what moves it, in CSS px relative to the grid. */
export interface BlobInput {
  /** Centre and size of the card it surrounds. */
  cx: number
  cy: number
  w: number
  h: number
  /** Time in ms, for the ripples. */
  t: number
  /** The (lagged) pointer, which the blob bulges toward. */
  px: number
  py: number
  /** The centre's velocity in px per frame, which stretches the blob along it. */
  vx: number
  vy: number
  /** 0 to about 1.1: grows the blob in and out. */
  pop: number
}

// The base outline is a superellipse (exponent 7) this far outside the card, its centre a little
// below the card's, so it is tighter above (where the row above's text is) than below. That still
// contains the card's corners for any card from 176 to 300px wide; ripples and the bulge make it
// liquid.
const PAD_X = 20
const PAD_Y = 24
const SHIFT = 8
const N = 7
const POINTS = 72

// Ripples run around the edge, only ever outward, so the card stays covered.
const RIPPLES = [
  { k: 2, amp: 12, speed: 0.0016, phase: 0 },
  { k: 3, amp: 9, speed: -0.0023, phase: 1.7 },
  { k: 5, amp: 5, speed: 0.0031, phase: 3.1 },
]
const BULGE = 30 // px, when the pointer is at or past the card's edge
const BULGE_WIDTH = 0.6 // radians

// Reach past the card, so neighbouring text stays on the page colour: under the 28px column gap
// beside the text and under the 44px row gap above, where the row above's text ends. Beside the
// cover and below the card it may go further: past the gap it is behind an opaque cover.
export const REACH = { side: 60, text: 22, top: 40, bottom: 60 }

const pow = (c: number) => Math.sign(c) * Math.abs(c) ** (2 / N)

/** Reach past an edge, eased toward `limit` instead of cut at it, so the outline stays round. */
const ease = (reach: number, limit: number) => (reach > 0 ? limit * Math.tanh(reach / limit) : reach)

/** 0 above `a`, 1 below `b`, smooth between. */
const smooth = (y: number, a: number, b: number) => {
  const t = clamp((y - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** The blob's outline, as points around it. */
export function blob(b: BlobInput): Array<[number, number]> {
  const a = b.w / 2 + PAD_X
  const bb = b.h / 2 + PAD_Y
  // The pointer, in the outline's own angle space.
  const cy = b.cy + SHIFT
  const qx = (b.px - b.cx) / a
  const qy = (b.py - cy) / bb
  const toward = Math.atan2(qy, qx)
  const bulge = BULGE * clamp(Math.hypot(qx, qy) * 1.4 - 0.4, 0, 1)
  // Stretch along the velocity, squash across it, up to 18 %.
  const speed = Math.hypot(b.vx, b.vy)
  const s = Math.min(speed * 0.008, 0.18)
  const ux = speed ? b.vx / speed : 0
  const uy = speed ? b.vy / speed : 0

  const left = b.cx - b.w / 2
  const right = b.cx + b.w / 2
  const top = b.cy - b.h / 2
  const textTop = top + b.w // covers are square
  const out: Array<[number, number]> = []
  for (let i = 0; i < POINTS; i++) {
    const th = (i / POINTS) * Math.PI * 2
    let x = a * pow(Math.cos(th))
    let y = bb * pow(Math.sin(th))
    let extra = 0
    for (const r of RIPPLES) extra += r.amp * (0.5 + 0.5 * Math.sin(r.k * th + r.speed * b.t + r.phase))
    const d = Math.atan2(Math.sin(th - toward), Math.cos(th - toward))
    extra += bulge * Math.exp(-(d * d) / (2 * BULGE_WIDTH * BULGE_WIDTH))
    const len = Math.hypot(x, y)
    x += (x / len) * extra
    y += (y / len) * extra
    const along = x * ux + y * uy
    x = (x + ux * along * s - (x - ux * along) * s * 0.5) * b.pop
    y = (y + uy * along * s - (y - uy * along) * s * 0.5) * b.pop
    x += b.cx
    y += cy
    const bottom = top + b.h
    y = y < top ? top - ease(top - y, REACH.top) : bottom + ease(y - bottom, REACH.bottom)
    // Beside the text the limit is the column gap's; it eases in over the cover's last 30px.
    const side = REACH.side + (REACH.text - REACH.side) * smooth(y, textTop - 30, textTop)
    x = x < left ? left - ease(left - x, side) : right + ease(x - right, side)
    out.push([x, y])
  }
  return out
}

export const toPath = (pts: Array<[number, number]>) => `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`
