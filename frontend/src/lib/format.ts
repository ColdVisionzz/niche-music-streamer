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

/** "now playing", "just now", "3 min ago", "5 h ago", "yesterday", "4 days ago", then a date. */
export function timeAgo(unixSeconds: number | undefined, now = Date.now()): string {
  if (unixSeconds === undefined) return 'now playing'
  const then = new Date(unixSeconds * 1000)
  const min = Math.floor((now - then.getTime()) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((midnight(new Date(now)) - midnight(then)) / 86_400_000)
  if (days === 0) return `${Math.floor(min / 60)} h ago`
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return then.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(then.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) })
}

export const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(' ')
