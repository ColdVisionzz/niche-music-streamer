// Turns analyser frequency data into column levels for the terminal-style spectrum.

/**
 * `cols` levels from 0 to 1. Bins are grouped on a log scale, so bass and treble each get a
 * fair share of the columns; the top bins (mostly silence in MP3s) are left out unless asked for.
 */
export function levels(bins: ArrayLike<number>, cols: number, sampleRate = 44100, from = 40, to = 16000): number[] {
  const n = bins.length
  const lo = Math.max(1, Math.round((from / (sampleRate / 2)) * n))
  const hi = Math.min(n, Math.round((to / (sampleRate / 2)) * n))
  const out: number[] = []
  for (let c = 0; c < cols; c++) {
    const a = Math.floor(lo * (hi / lo) ** (c / cols))
    const b = Math.max(a + 1, Math.floor(lo * (hi / lo) ** ((c + 1) / cols)))
    let max = 0
    for (let i = a; i < b && i < n; i++) max = Math.max(max, bins[i]!)
    out.push(max / 255)
  }
  return out
}
