// Every /niche request carries the client's Subsonic credentials (u, t, s, v, c), exactly as
// /rest does. They are checked by asking Navidrome: a ping with the same parameters. The
// sidecar has no credentials of its own. Successes are cached for 5 minutes, keyed by a hash
// of u+t+s; failures are never cached.
import { createHash } from 'node:crypto'

const TTL = 5 * 60_000

export type AuthResult = 'ok' | 'denied' | 'unavailable'

export function makeAuth(navidrome: string, fetchFn: typeof fetch = fetch, now: () => number = Date.now) {
  const valid = new Map<string, number>() // key -> expiry

  return async function check(params: URLSearchParams): Promise<AuthResult> {
    const u = params.get('u')
    const t = params.get('t')
    const s = params.get('s')
    if (!u || !t || !s) return 'denied'
    const key = createHash('sha256').update(`${u}\0${t}\0${s}`).digest('hex')
    if ((valid.get(key) ?? 0) > now()) return 'ok'

    const q = new URLSearchParams({ u, t, s, v: params.get('v') || '1.16.1', c: params.get('c') || 'niche', f: 'json' })
    let body: { 'subsonic-response'?: { status?: string } }
    try {
      const res = await fetchFn(`${navidrome}/rest/ping.view?${q}`)
      body = await res.json()
    } catch {
      return 'unavailable'
    }
    if (body['subsonic-response']?.status !== 'ok') return 'denied'

    for (const [k, exp] of valid) if (exp <= now()) valid.delete(k)
    valid.set(key, now() + TTL)
    return 'ok'
  }
}
