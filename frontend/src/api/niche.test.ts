import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNicheClient } from './niche'
import { makeCredentials, SubsonicError } from './subsonic'

const creds = makeCredentials('u', 'p', 's')
const respond = (status: number, body: unknown = {}) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))

afterEach(() => vi.unstubAllGlobals())

describe('niche client', () => {
  it('sends the Subsonic auth parameters', async () => {
    respond(200, { status: 'ok' })
    await createNicheClient(creds).health()
    const url = vi.mocked(fetch).mock.calls[0]![0] as string
    expect(url).toMatch(/^\/niche\/health\?u=u&t=[0-9a-f]{32}&s=s&v=1\.16\.1&c=niche$/)
  })

  it('streams through the sidecar with the id and the credentials only', () => {
    const q = new URL(createNicheClient(creds).streamUrl('a&b'), 'http://x')
    expect(q.pathname).toBe('/niche/stream')
    expect([...q.searchParams.keys()]).toEqual(['id', 'u', 't', 's', 'v', 'c'])
    expect(q.searchParams.get('id')).toBe('a&b')
  })

  it('maps 401 to an auth error and reports it', async () => {
    respond(401)
    const onAuth = vi.fn()
    const err = await createNicheClient(creds, onAuth).health().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SubsonicError)
    expect((err as SubsonicError).kind).toBe('auth')
    expect(onAuth).toHaveBeenCalledOnce()
  })

  it.each([
    [429, 'rate-limit'],
    [503, 'network'],
    [500, 'server'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    respond(status)
    await expect(createNicheClient(creds).health()).rejects.toMatchObject({ kind })
  })

  it('maps a failed fetch to a network error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    await expect(createNicheClient(creds).health()).rejects.toMatchObject({ kind: 'network' })
  })
})
