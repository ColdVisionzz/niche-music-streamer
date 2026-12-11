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

// Rounded minutes under an hour, else hours with one decimal (3.5, 12). Nothing under 30 s.
function listenedAmount(seconds: number): [number, 'minute' | 'hour'] | null {
  const min = Math.round(seconds / 60)
  if (!(min > 0)) return null
  return min < 60 ? [min, 'minute'] : [Math.round(seconds / 360) / 10, 'hour']
}

/** "listened for 45 minutes", "listened for 3.5 hours", "listened for 1 hour"; nothing for 0. */
export function formatListened(seconds: number): string {
  const a = listenedAmount(seconds)
  return a ? `listened for ${plural(...a)}` : ''
}

/** The compact form for a list row: "45 min", "3.5 h"; nothing for 0. */
export function formatListenedShort(seconds: number): string {
  const a = listenedAmount(seconds)
  return a ? `${a[0]} ${a[1] === 'minute' ? 'min' : 'h'}` : ''
}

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

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/**
 * A Last.fm biography (HTML with a "Read more on Last.fm" link and a licence line) as plain text,
 * so it never goes into the page as markup. The page credits Last.fm itself.
 */
export function plainBiography(html: string | undefined): string {
  return (html ?? '')
    .replace(/<a\b[^>]*>\s*Read more on Last\.fm\s*<\/a>\.?/gi, '')
    .replace(/\s*User-contributed text is available under the Creative Commons[^.]*(\.[^.]*apply)?\.?/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    // Number() reads "065" and "0x41" alike. Bios are user-edited, so an out-of-range code stays as text instead of throwing.
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m
      const code = Number('0' + e.slice(1))
      return code <= 0x10ffff ? String.fromCodePoint(code) : m
    })
    .replace(/[ \t]+/g, ' ')
    .trim()
}

/** A remote link fit for an href: http(s) only, without its query or fragment (tracking). */
export function cleanLink(url: string | undefined): string | undefined {
  try {
    const u = new URL(url ?? '')
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined
    u.search = u.hash = ''
    return u.href
  } catch {
    return undefined
  }
}

export const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(' ')

/** The tab's title: `▶ title · artist` while playing, `❚❚ …` paused, the app's name with nothing loaded. */
export const tabTitle = (song: { title: string; artist: string } | undefined, playing: boolean, app: string) =>
  song ? `${playing ? '▶' : '❚❚'} ${song.title} · ${song.artist}` : app
