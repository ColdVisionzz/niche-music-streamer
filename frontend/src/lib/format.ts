export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export function formatDuration(seconds: number): string {
  const m = Math.round(seconds / 60)
  return m >= 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} min`
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** "4.5/5", or "–/5" when unrated. */
export const formatRating = (rating: number) => `${rating || '–'}/5`

/** "128 plays"; nothing for zero or unknown. */
export const formatPlays = (n: number | undefined) => (n ? plural(n, 'play') : '')

export const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(' ')
