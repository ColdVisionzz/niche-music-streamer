import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchRecentTracks, fetchTopAlbums, fetchTopTracks } from './lastfm.ts'

const page = (n: number, total: number, albums: unknown[]) => ({ topalbums: { album: albums, '@attr': { page: String(n), totalPages: String(total) } } })
const fake = (responses: unknown[]) => {
  const urls: string[] = []
  const fetchFn = (async (url: string) => {
    urls.push(url)
    return new Response(JSON.stringify(responses.shift()))
  }) as typeof fetch
  return { urls, fetchFn }
}

test('pages through the whole list and keeps name, artist, mbid and playcount', async () => {
  const f = fake([
    page(1, 2, [{ name: 'Crest', mbid: 'm1', playcount: '120', artist: { name: 'Bladee & Ecco2k' } }]),
    page(2, 2, [{ name: 'Gluee', mbid: '', playcount: '7', artist: { name: 'Bladee' } }]),
  ])
  const rows = await fetchTopAlbums('KEY', 'lastfm-user', f.fetchFn)
  assert.deepEqual(rows, [
    { name: 'Crest', artist: 'Bladee & Ecco2k', mbid: 'm1', playcount: 120 },
    { name: 'Gluee', artist: 'Bladee', playcount: 7 },
  ])
  assert.equal(f.urls.length, 2)
  assert.match(f.urls[1]!, /method=user\.gettopalbums&user=lastfm-user&period=overall&limit=1000&page=2&api_key=KEY/)
})

test('backs off and retries when rate-limited (error 29)', async () => {
  const waits: number[] = []
  const f = fake([{ error: 29, message: 'Rate limit exceeded' }, page(1, 1, [])])
  await fetchTopAlbums('KEY', 'u', f.fetchFn, async (ms) => void waits.push(ms))
  assert.deepEqual(waits, [60_000])
  assert.equal(f.urls.length, 2)
})

test('other errors are reported', async () => {
  const f = fake([{ error: 10, message: 'Invalid API key' }])
  await assert.rejects(fetchTopAlbums('BAD', 'u', f.fetchFn), /Last\.fm error 10: Invalid API key/)
})

test('top tracks use the same paging and row shape', async () => {
  const f = fake([
    { toptracks: { track: [{ name: 'Hollywood Baby', mbid: 'm', playcount: '625', artist: { name: '100 gecs', mbid: 'x' } }], '@attr': { totalPages: '2' } } },
    { toptracks: { track: [{ name: 'FEVER', playcount: '3', artist: { name: 'BUCKSHOT & FAKEMINK' } }], '@attr': { totalPages: '2' } } },
  ])
  const rows = await fetchTopTracks('KEY', 'u', f.fetchFn)
  assert.deepEqual(rows, [
    { name: 'Hollywood Baby', artist: '100 gecs', mbid: 'm', playcount: 625 },
    { name: 'FEVER', artist: 'BUCKSHOT & FAKEMINK', playcount: 3 },
  ])
  assert.match(f.urls[0]!, /method=user\.gettoptracks&/)
})

test('recent tracks: now playing first, then dated rows; rows without a name are dropped', async () => {
  const f = fake([
    {
      recenttracks: {
        track: [
          { name: 'Takyon (Death Yon)', mbid: 'd1', artist: { '#text': 'Death Grips' }, album: { '#text': 'Exmilitary' }, '@attr': { nowplaying: 'true' } },
          { name: 'FEVER', mbid: '', artist: { '#text': 'BUCKSHOT & FAKEMINK' }, album: { '#text': 'FEVER' }, date: { uts: '1795906536' } },
          { artist: { '#text': 'x' } },
        ],
      },
    },
  ])
  const rows = await fetchRecentTracks('KEY', 'u', 50, f.fetchFn)
  assert.deepEqual(rows, [
    { name: 'Takyon (Death Yon)', artist: 'Death Grips', album: 'Exmilitary', mbid: 'd1', nowPlaying: true },
    { name: 'FEVER', artist: 'BUCKSHOT & FAKEMINK', album: 'FEVER', date: 1795906536 },
  ])
  assert.match(f.urls[0]!, /method=user\.getrecenttracks&user=u&limit=50&/)
})
