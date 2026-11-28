import { describe, expect, it } from 'vitest'
import { authParams, buildUrl, createClient, makeCredentials, randomSalt } from './subsonic'

describe('token auth', () => {
  // Example from the Subsonic API documentation (http://www.subsonic.org/pages/api.jsp).
  it('matches the documented example token', () => {
    const creds = makeCredentials('admin', 'sesame', 'c19b2d')
    expect(creds).toEqual({ username: 'admin', salt: 'c19b2d', token: '26719a1196d2a940705a59634eb18eab' })
  })

  it('hashes password + salt (not salt + password)', () => {
    // md5("abc") = 900150983cd24fb0d6963f7d28e17f72
    expect(makeCredentials('u', 'ab', 'c').token).toBe('900150983cd24fb0d6963f7d28e17f72')
  })

  it('generates a fresh random hex salt each time', () => {
    const a = randomSalt()
    const b = randomSalt()
    expect(a).toMatch(/^[0-9a-f]{16}$/)
    expect(a).not.toBe(b)
    expect(makeCredentials('u', 'pw').salt).toMatch(/^[0-9a-f]{16}$/)
  })

  it('never puts the password in credentials or request URLs', () => {
    const password = 'correct horse battery staple'
    const creds = makeCredentials('me', password)
    expect(JSON.stringify(creds)).not.toContain(password)
    const url = buildUrl(creds, 'stream', { id: '1' })
    expect(url).not.toContain(encodeURIComponent(password))
    expect(url).not.toContain('p=')
    const params = authParams(creds)
    expect(params.get('t')).toBe(creds.token)
    expect(params.get('s')).toBe(creds.salt)
    expect(params.get('u')).toBe('me')
  })

  it('repeats array params for multi-value endpoints', () => {
    const url = buildUrl(makeCredentials('u', 'p', 's'), 'updatePlaylist', { playlistId: '9', songIdToAdd: ['a', 'b'] })
    const q = new URL(url, 'http://x').searchParams
    expect(q.getAll('songIdToAdd')).toEqual(['a', 'b'])
  })

  it('requests the original file so the browser can seek', () => {
    const client = createClient(makeCredentials('u', 'p', 's'))
    expect(new URL(client.streamUrl('42'), 'http://x').searchParams.get('format')).toBe('raw')
  })
})
