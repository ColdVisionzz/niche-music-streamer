// Creating and removing Navidrome accounts from the admin tab. Navidrome 0.64.2 answers 501 to
// Subsonic createUser and deleteUser, so this uses its native API, which wants a session token
// from /auth/login. The sidecar has no credentials of its own: each change carries the acting
// admin's password, signs in on the internal network for that one call, and drops the token.
// Caddy does not proxy /auth or /api, so only the sidecar reaches them. Bodies are never logged.
import { HttpError } from './albums.ts'

const NAME = /^[\w.-]{1,64}$/
const MIN_PASSWORD = 8

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** { user, password } for a new account. Throws 400 on anything else. */
export function newAccount(body: unknown) {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const user = str(b.user).trim()
  const password = str(b.password)
  if (!NAME.test(user)) throw new HttpError(400, 'A username is 1 to 64 letters, digits, dots, dashes or underscores.')
  if (password.length < MIN_PASSWORD) throw new HttpError(400, `A password needs at least ${MIN_PASSWORD} characters.`)
  return { user, password }
}

export function createAccounts(navidrome: string, fetchFn: typeof fetch = fetch) {
  async function nd(path: string, init: RequestInit) {
    try {
      return await fetchFn(`${navidrome}${path}`, { ...init, signal: AbortSignal.timeout(5000) })
    } catch {
      throw new HttpError(503, 'cannot reach Navidrome')
    }
  }

  /** A native API session for the acting admin. A wrong password is 400, not 401, so the app keeps its session. */
  async function signIn(admin: string, password: unknown) {
    const res = await nd('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: admin, password: str(password) }),
    })
    if (res.status === 401) throw new HttpError(400, 'Your password is wrong.')
    const token = res.ok ? str(((await res.json()) as { token?: unknown }).token) : ''
    if (!token) throw new HttpError(502, `Navidrome refused the sign-in (HTTP ${res.status})`)
    return (path: string, method: string, body?: unknown) =>
      nd(path, {
        method,
        headers: { 'x-nd-authorization': `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
  }

  /** Adds a regular (non-admin) account. Navidrome gives it the libraries marked for new users. */
  async function create(admin: string, adminPassword: unknown, body: unknown) {
    const { user, password } = newAccount(body)
    const api = await signIn(admin, adminPassword)
    const res = await api('/api/user', 'POST', { userName: user, name: user, password, isAdmin: false })
    if (res.ok) return { user }
    const errors = ((await res.json().catch(() => null)) as { errors?: Record<string, unknown> } | null)?.errors
    if (errors?.userName) throw new HttpError(409, `${user} already has an account.`)
    throw new HttpError(502, `Navidrome refused to create the account (HTTP ${res.status})`)
  }

  /** Deletes an account; Navidrome drops its playlists, play counts and ratings with it. Never the caller's own. */
  async function remove(admin: string, adminPassword: unknown, user: unknown) {
    const name = str(user).toLowerCase()
    if (!name) throw new HttpError(400, 'user is required')
    if (name === admin.toLowerCase()) throw new HttpError(400, 'You cannot remove your own account.')
    const api = await signIn(admin, adminPassword)
    const list = await api('/api/user', 'GET')
    if (!list.ok) throw new HttpError(502, `Navidrome refused to list accounts (HTTP ${list.status})`)
    const found = ((await list.json()) as Array<{ id: string; userName: string }>).find((u) => u.userName.toLowerCase() === name)
    if (!found) throw new HttpError(400, 'That account does not exist.')
    const res = await api(`/api/user/${encodeURIComponent(found.id)}`, 'DELETE')
    if (!res.ok) throw new HttpError(502, `Navidrome refused to remove the account (HTTP ${res.status})`)
    return { user: found.userName }
  }

  return { create, remove }
}
