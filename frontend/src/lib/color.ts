// Picks one accent color from cover art. Cover art is same-origin (via Caddy), so the
// canvas is not tainted and pixels can be read.

const FALLBACK: [number, number] = [32, 55] // warm amber, used for greyscale or missing art

export async function extractAccent(url: string): Promise<string> {
  const img = new Image()
  img.src = url
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 24
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return accentFromHue(...FALLBACK)
  ctx.drawImage(img, 0, 0, 24, 24)
  return pickAccent(ctx.getImageData(0, 0, 24, 24).data)
}

/** Groups pixels into hue buckets weighted by chroma and returns the strongest bucket's color. */
export function pickAccent(rgba: Uint8ClampedArray): string {
  const BUCKETS = 18
  const weight = new Array<number>(BUCKETS).fill(0)
  const satSum = new Array<number>(BUCKETS).fill(0)
  const hueX = new Array<number>(BUCKETS).fill(0)
  const hueY = new Array<number>(BUCKETS).fill(0)
  let total = 0

  for (let i = 0; i < rgba.length; i += 4) {
    const [h, s, l] = rgbToHsl(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)
    const chroma = s * (1 - Math.abs(2 * l - 1)) // low for greys, near-black and near-white
    if (chroma < 0.08) continue
    const b = Math.floor((h / 360) * BUCKETS) % BUCKETS
    weight[b]! += chroma
    satSum[b]! += s * chroma
    // Average hue as a vector so 359° and 1° average to 0°, not 180°.
    hueX[b]! += Math.cos((h * Math.PI) / 180) * chroma
    hueY[b]! += Math.sin((h * Math.PI) / 180) * chroma
    total += chroma
  }

  if (total < 2) return accentFromHue(...FALLBACK)
  const best = weight.indexOf(Math.max(...weight))
  const hue = ((Math.atan2(hueY[best]!, hueX[best]!) * 180) / Math.PI + 360) % 360
  return accentFromHue(hue, (satSum[best]! / weight[best]!) * 100)
}

// Fixed lightness keeps the accent readable on the dark background whatever the art.
function accentFromHue(hue: number, saturation: number) {
  const s = Math.min(78, Math.max(38, saturation))
  return `hsl(${Math.round(hue)} ${Math.round(s)}% 66%)`
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h *= 60
  return [h < 0 ? h + 360 : h, s, l]
}
