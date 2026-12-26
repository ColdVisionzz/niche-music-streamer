// Every /niche request carries the client's Subsonic credentials (u, t, s, v, c), exactly as
// /rest does. They are checked by asking Navidrome: a ping with the same parameters. The
// sidecar has no credentials of its own. Successes are cached for 5 minutes, keyed by a hash
// of u+t+s; failures are never cached.
import { createHash } from 'node:crypto'

const TTL = 5 * 60_000

export type AuthResult = 'ok' | 'denied' | 'unavailable'

/**
 * Whether a /niche request needs Navidrome's adminRole. The sidecar's files hold the owner's
 * data, shared by every account, so only admins may change them. Other users can read, and can
 * report their own plays (each user has their own log).
 */
export const needsAdmin = (method: string, path: string) =>
  path.startsWith('/niche/admin/') || (method !== 'GET' && !OPEN_WRITES.some(([m, re]) => m === method && re.test(path)))

// Writes any signed-in user may make: their own plays, album requests and votes, their own part in a room (rooms.ts), what they send or got (sends.ts), their notes on songs (notes.ts), their own queue (handoff.ts), their shelf (later.ts), their score of the day (guess.ts), and their blends (blends.ts).
const OPEN_WRITES: Array<[string, RegExp]> = [
  ['POST', /^\/niche\/plays$/],
  ['POST', /^\/niche\/plays\/import$/],
  ['DELETE', /^\/niche\/plays\/import$/],
  ['POST', /^\/niche\/wishlist$/],
  ['PUT', /^\/niche\/wishlist\/[^/]+\/vote$/],
  ['DELETE', /^\/niche\/wishlist\/[^/]+$/],
  ['PUT', /^\/niche\/room$/],
  ['DELETE', /^\/niche\/room$/],
  ['DELETE', /^\/niche\/room\/guest$/],
  ['POST', /^\/niche\/room\/songs$/],
  ['POST', /^\/niche\/sends$/],
  ['PUT', /^\/niche\/sends\/[^/]+$/],
  ['DELETE', /^\/niche\/sends\/[^/]+$/],
  ['PUT', /^\/niche\/later\/[^/]+$/],
  ['DELETE', /^\/niche\/later\/[^/]+$/],
  ['PUT', /^\/niche\/handoff$/],
  ['PUT', /^\/niche\/guess$/],
  ['POST', /^\/niche\/notes$/],
  ['DELETE', /^\/niche\/notes\/[^/]+$/],
  ['POST', /^\/niche\/blends$/],
  ['DELETE', /^\/niche\/blends$/],
]

type Body = { 'subsonic-response'?: { status?: string; user?: { adminRole?: boolean } } }

export function makeAuth(navidrome: string, fetchFn: typeof fetch = fetch, now: () => number = Date.now) {
  const valid = new Map<string, { exp: number; user: string }>()
  // Admin rights, cached the same way: key -> { admin, expiry }. A valid
  // non-admin is cached too; failures never are.
  const roles = new Map<string, { admin: boolean; exp: number; user: string }>()

  function parts(params: URLSearchParams) {
    const u = params.get('u')
    const t = params.get('t')
    const s = params.get('s')
    if (!u || !t || !s) return null
    const key = createHash('sha256').update(`${u}\0${t}\0${s}`).digest('hex')
    return { u, key, q: new URLSearchParams({ u, t, s, v: params.get('v') || '1.16.1', c: params.get('c') || 'niche', f: 'json' }) }
  }

  async function ask(path: string, q: URLSearchParams): Promise<Body | 'unavailable'> {
    try {
      const res = await fetchFn(`${navidrome}/rest/${path}?${q}`)
      return (await res.json()) as Body
    } catch {
      return 'unavailable'
    }
  }

  function prune(map: Map<string, { exp: number }>) {
    for (const [k, v] of map) if (v.exp <= now()) map.delete(k)
  }

  async function check(params: URLSearchParams): Promise<AuthResult> {
    const p = parts(params)
    if (!p) return 'denied'
    if ((valid.get(p.key)?.exp ?? 0) > now()) return 'ok'
    const body = await ask('ping.view', p.q)
    if (body === 'unavailable') return body
    if (body['subsonic-response']?.status !== 'ok') return 'denied'
    prune(valid)
    valid.set(p.key, { exp: now() + TTL, user: p.u.toLowerCase() })
    return 'ok'
  }

  /** 'ok' for an admin, 'forbidden' for a valid non-admin. Navidrome decides, through getUser with the caller's own credentials. */
  async function admin(params: URLSearchParams): Promise<AuthResult | 'forbidden'> {
    const p = parts(params)
    if (!p) return 'denied'
    const hit = roles.get(p.key)
    if (hit && hit.exp > now()) return hit.admin ? 'ok' : 'forbidden'
    const q = new URLSearchParams(p.q)
    q.set('username', p.u)
    const body = await ask('getUser.view', q)
    if (body === 'unavailable') return body
    const r = body['subsonic-response']
    if (r?.status !== 'ok' || !r.user) return 'denied'
    const isAdmin = r.user.adminRole === true
    prune(roles)
    roles.set(p.key, { admin: isAdmin, exp: now() + TTL, user: p.u.toLowerCase() })
    return isAdmin ? 'ok' : 'forbidden'
  }

  /** An account that is gone: ask Navidrome again at its next request, not in five minutes. */
  function forget(user: string) {
    for (const map of [valid, roles] as Array<Map<string, { user: string }>>) for (const [k, v] of map) if (v.user === user.toLowerCase()) map.delete(k)
  }

  return Object.assign(check, { admin, forget })
}
