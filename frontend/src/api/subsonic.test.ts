import { afterEach, describe, expect, it, vi } from 'vitest'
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
    const url = buildUrl(makeCredentials('u', 'p', 's'), 'scrobble', { id: ['a', 'b'] })
    const q = new URL(url, 'http://x').searchParams
    expect(q.getAll('id')).toEqual(['a', 'b'])
  })
})

describe('coverArtUrl', () => {
  const client = createClient(makeCredentials('u', 'p', 's'))
  it('asks for square (so re-encoded) resized covers and the plain original at size 0', () => {
    const resized = new URLSearchParams(client.coverArtUrl('al-1_0123456789abcdef', 512)!.split('?')[1])
    expect([resized.get('size'), resized.get('square'), resized.get('rev')]).toEqual(['512', 'true', '3'])
    const original = new URLSearchParams(client.coverArtUrl('al-1_0123456789abcdef', 0)!.split('?')[1])
    expect([original.get('size'), original.get('square')]).toEqual(['0', null])
    expect(client.coverArtUrl(undefined, 512)).toBeUndefined()
  })
})

describe('getLyrics', () => {
  afterEach(() => vi.unstubAllGlobals())
  const client = createClient(makeCredentials('u', 'p', 's'))
  const reply = (o: object) => vi.stubGlobal('fetch', vi.fn(async () => Response.json({ 'subsonic-response': { status: 'ok', ...o } })))

  it('asks by song id and returns the structured lyrics', async () => {
    const lyrics = [{ lang: 'eng', synced: true, line: [{ start: 0, value: 'hi' }] }]
    reply({ lyricsList: { structuredLyrics: lyrics } })
    expect(await client.getLyrics('s1')).toEqual(lyrics)
    const url = new URL(vi.mocked(fetch).mock.calls[0]![0] as string, 'http://x')
    expect([url.pathname, url.searchParams.get('id')]).toEqual(['/rest/getLyricsBySongId', 's1'])
  })

  it('an empty list when a song has none', async () => {
    reply({ lyricsList: {} })
    expect(await client.getLyrics('s1')).toEqual([])
    reply({})
    expect(await client.getLyrics('s1')).toEqual([])
  })
})

describe('hearts', () => {
  const client = createClient(makeCredentials('u', 'p', 's'))
  const urls: string[] = []
  const answer = (body: object) =>
    vi.stubGlobal('fetch', async (url: string) => (urls.push(url), Response.json({ 'subsonic-response': { status: 'ok', ...body } })))
  afterEach(() => {
    vi.unstubAllGlobals()
    urls.length = 0
  })
  const call = (i: number) => new URL(urls[i]!, 'http://x')

  it('stars and unstars a song by id', async () => {
    answer({})
    await client.star('s1')
    await client.unstar('s2')
    expect([call(0).pathname, call(0).searchParams.get('id')]).toEqual(['/rest/star', 's1'])
    expect([call(1).pathname, call(1).searchParams.get('id')]).toEqual(['/rest/unstar', 's2'])
  })

  it('lists starred songs, and none when nothing is starred', async () => {
    answer({ starred2: { song: [{ id: 's1' }], album: [{ id: 'a1' }] } })
    expect(await client.getStarred2()).toEqual([{ id: 's1' }])
    expect(call(0).pathname).toBe('/rest/getStarred2')
    answer({ starred2: {} })
    expect(await client.getStarred2()).toEqual([])
  })
})

describe('getNowPlaying', () => {
  afterEach(() => vi.unstubAllGlobals())
  const client = createClient(makeCredentials('u', 'p', 's'))
  const reply = (o: object) => vi.stubGlobal('fetch', vi.fn(async () => Response.json({ 'subsonic-response': { status: 'ok', ...o } })))

  it('returns the entries, and an empty list when nobody is playing', async () => {
    const entry = { id: 's1', title: 't', album: 'a', albumId: 'al1', artist: 'x', duration: 1, username: 'alice', minutesAgo: 0, playerId: 1 }
    reply({ nowPlaying: { entry: [entry] } })
    expect(await client.getNowPlaying()).toEqual([entry])
    expect(new URL(vi.mocked(fetch).mock.calls[0]![0] as string, 'http://x').pathname).toBe('/rest/getNowPlaying')
    reply({ nowPlaying: {} })
    expect(await client.getNowPlaying()).toEqual([])
  })
})

describe('getAlbumInfo2', () => {
  afterEach(() => vi.unstubAllGlobals())
  const client = createClient(makeCredentials('u', 'p', 's'))
  const reply = (o: object) => vi.stubGlobal('fetch', vi.fn(async () => Response.json({ 'subsonic-response': { status: 'ok', ...o } })))

  it('asks by album id and returns the notes and links, or nothing', async () => {
    const info = { notes: 'A record. <a href="https://www.last.fm/music/x/y">Read more on Last.fm</a>', musicBrainzId: 'm1', lastFmUrl: 'https://www.last.fm/music/x/y' }
    reply({ albumInfo: info })
    expect(await client.getAlbumInfo2('al1')).toEqual(info)
    const url = new URL(vi.mocked(fetch).mock.calls[0]![0] as string, 'http://x')
    expect([url.pathname, url.searchParams.get('id')]).toEqual(['/rest/getAlbumInfo2', 'al1'])
    reply({})
    expect(await client.getAlbumInfo2('al1')).toEqual({})
  })
})

describe('getAlbum', () => {
  afterEach(() => vi.unstubAllGlobals())
  const order = async (song: Array<{ id: string; track?: number; discNumber?: number }>) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ 'subsonic-response': { status: 'ok', album: { id: 'a', song } } })))
    return (await createClient({ username: 'u', salt: 's', token: 't' }).getAlbum('a')).song.map((x) => x.id)
  }
  it('puts songs without a disc number among those of disc 1', async () => {
    expect(await order([{ id: '2', track: 2 }, { id: '3', track: 3 }, { id: '1', track: 1, discNumber: 1 }, { id: '4', track: 4, discNumber: 1 }])).toEqual(['1', '2', '3', '4'])
  })
  it('keeps discs apart, and the order of songs without numbers', async () => {
    expect(await order([{ id: 'b1', track: 1, discNumber: 2 }, { id: 'a2', track: 2, discNumber: 1 }, { id: 'a1', track: 1, discNumber: 1 }])).toEqual(['a1', 'a2', 'b1'])
    expect(await order([{ id: 'x' }, { id: 'y' }, { id: 'z' }])).toEqual(['x', 'y', 'z'])
  })
})
