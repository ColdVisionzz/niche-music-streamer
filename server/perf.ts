// In-memory numbers for the admin perf tab: a fixed-size ring buffer and
// percentiles. Nothing here touches the disk; it is all lost on restart, which is fine.

/** The newest `capacity` items; older ones are overwritten. */
export class Ring<T> {
  #items: T[] = []
  #next = 0
  capacity: number
  constructor(capacity: number) {
    this.capacity = capacity
  }
  push(item: T) {
    if (this.#items.length < this.capacity) this.#items.push(item)
    else this.#items[this.#next] = item
    this.#next = (this.#next + 1) % this.capacity
  }
  /** Oldest first. */
  values(): T[] {
    return this.#items.length < this.capacity ? [...this.#items] : [...this.#items.slice(this.#next), ...this.#items.slice(0, this.#next)]
  }
  get size() {
    return this.#items.length
  }
}

/** The p-th percentile (0-100) by nearest rank, or null for no values. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!
}

export interface RequestRecord {
  at: number
  route: string
  status: number
  ms: number
  /** The Subsonic username, once auth() has accepted it. Admins see it; it is never logged. */
  user?: string
}

export interface UserStats {
  user: string
  requests: number
  /** Unix ms of the user's latest request. */
  lastAt: number
}

/** Requests per user in the hour before `now`, busiest first. */
export function userStats(records: RequestRecord[], now: number): UserStats[] {
  const by = new Map<string, UserStats>()
  for (const r of records) {
    if (!r.user || r.at <= now - 3_600_000) continue
    const u = by.get(r.user) ?? { user: r.user, requests: 0, lastAt: 0 }
    u.requests++
    u.lastAt = Math.max(u.lastAt, r.at)
    by.set(r.user, u)
  }
  return [...by.values()].sort((a, b) => b.requests - a.requests || b.lastAt - a.lastAt)
}

/** A route without its ids, so /niche/ratings/abc and /niche/ratings/xyz share a row. */
export function routeOf(method: string, path: string): string {
  return `${method} ${path.replace(/^(\/niche\/(?:listened|ratings|picks|sends|notes|later))\/[^/]+$/, '$1/:id').replace(/^(\/niche\/(?:admin\/)?wishlist)\/[^/]+/, '$1/:id')}`
}

export interface RouteStats {
  route: string
  count: number
  p50: number | null
  p95: number | null
  errors4xx: number
  errors5xx: number
}

/** Per-route counts, p50 and p95, and errors, busiest first. */
export function routeStats(records: RequestRecord[]): RouteStats[] {
  const by = new Map<string, RequestRecord[]>()
  for (const r of records) {
    const had = by.get(r.route)
    if (had) had.push(r)
    else by.set(r.route, [r])
  }
  return [...by]
    .map(([route, rs]) => {
      const ms = rs.map((r) => r.ms)
      return {
        route,
        count: rs.length,
        p50: percentile(ms, 50),
        p95: percentile(ms, 95),
        errors4xx: rs.filter((r) => r.status >= 400 && r.status < 500).length,
        errors5xx: rs.filter((r) => r.status >= 500).length,
      }
    })
    .sort((a, b) => b.count - a.count || a.route.localeCompare(b.route))
}

/** Requests in the minute before `now`. */
export const perMinute = (records: RequestRecord[], now: number) => records.filter((r) => r.at > now - 60_000).length

/** Bytes as "812 MB". */
export function bytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1000 && i < units.length - 1) (n /= 1000), i++
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`
}

/** "1GB", "100MB", "512 KiB" (Navidrome's ND_IMAGECACHESIZE) in bytes, or null. */
export function parseSize(s: string): number | null {
  const m = s.trim().match(/^([\d.]+)\s*([kmgt]?)(i?)b?$/i)
  if (!m) return null
  const base = m[3] ? 1024 : 1000
  return Math.round(Number(m[1]) * base ** ' kmgt'.indexOf((m[2] || ' ').toLowerCase()))
}
