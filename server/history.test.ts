import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { encodeSince, fetchRecentPage, History, parsePage, type Scrobble } from './history.ts'

const raw = (uts: number | undefined, artist: string, name: string, album = 'A') => ({
  name,
  artist: { '#text': artist },
  album: { '#text': album },
  ...(uts ? { date: { uts: String(uts) } } : { '@attr': { nowplaying: 'true' } }),
})
const pageOf = (tracks: unknown, totalPages = 1) => ({ recenttracks: { track: tracks, '@attr': { totalPages: String(totalPages) } } })

test('parsePage drops now-playing rows, bad rows and duplicates', () => {
  const { rows, totalPages } = parsePage(
    pageOf([raw(undefined, 'Bladee', 'Now'), raw(200, 'Bladee', 'Gluee'), raw(200, 'Bladee', 'Gluee'), raw(100, '', 'No artist'), raw(9e12, 'X', 'Future')], 3),
  )
  assert.deepEqual(rows, [{ uts: 200, artist: 'Bladee', album: 'A', track: 'Gluee' }])
  assert.equal(totalPages, 3)
})

test('parsePage accepts a single track object, and rejects error bodies (even with HTTP 200)', () => {
  assert.equal(parsePage(pageOf(raw(5, 'a', 'b'))).rows.length, 1)
  assert.throws(() => parsePage({ error: 6, message: 'User not found' }), /Last\.fm error 6: User not found/)
  assert.throws(() => parsePage({}), /unexpected response/)
  assert.throws(() => parsePage(null), /unexpected response/)
})

test('fetchRecentPage sends limit=200 and the range, and retries temporary errors', async () => {
  const urls: string[] = []
  const replies = [{ error: 29, message: 'Rate limit' }, pageOf([raw(5, 'a', 'b')])]
  const fetchFn = (async (url: string) => (urls.push(url), new Response(JSON.stringify(replies.shift())))) as typeof fetch
  const waits: number[] = []
  const res = await fetchRecentPage('KEY', 'lastfm-user', { to: 99 }, fetchFn, async (ms) => void waits.push(ms))
  assert.equal(res.rows.length, 1)
  assert.equal(waits.length, 1)
  assert.match(urls[0]!, /method=user\.getrecenttracks&user=lastfm-user&limit=200&extended=0&page=1&api_key=KEY&format=json&to=99/)
})

test('encodeSince returns only newer rows, dictionary-encoded', () => {
  const rows: Scrobble[] = [
    { uts: 30, artist: 'Bladee', album: 'Gluee', track: 'Gluee' },
    { uts: 20, artist: 'Bladee', album: 'Gluee', track: 'Sunset' },
    { uts: 10, artist: 'Ecco2k', album: 'E', track: 'Peroxide' },
  ]
  assert.deepEqual(encodeSince(rows, 10), {
    artists: ['Bladee'],
    albums: ['Gluee'],
    tracks: ['Gluee', 'Sunset'],
    rows: [
      [30, 0, 0, 0],
      [20, 0, 0, 1],
    ],
  })
})

// A fake Last.fm with scrobbles at uts 1..n: newest first, 200 per page, honouring from/to.
function fakeLastfm(n: number, failAfter = Infinity) {
  let calls = 0
  const all = Array.from({ length: n }, (_, i) => ({ uts: n - i, artist: 'a', album: 'b', track: `t${n - i}` }))
  const fetchPage = async ({ from = 0, to = Infinity, page = 1 }: { from?: number; to?: number; page?: number }) => {
    if (++calls > failAfter) throw new Error('Last.fm: not reachable')
    const hits = all.filter((r) => r.uts >= from && r.uts <= to)
    return { rows: hits.slice((page - 1) * 200, page * 200), totalPages: Math.ceil(hits.length / 200) }
  }
  return { all, fetchPage, calls: () => calls }
}
const files = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'niche-history-'))
  return { dataPath: join(dir, 'scrobbles.ndjson'), statePath: join(dir, 'scrobbles-state.json') }
}
const lines = async (path: string) => (await readFile(path, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Scrobble)

test('backfill walks back newest first until complete, and the files agree', async () => {
  const lf = fakeLastfm(450)
  const h = new History({ ...(await files()), fetchPage: lf.fetchPage, gapMs: 0, flushEvery: 2 })
  await h.load()
  await h.backfill()
  assert.equal(h.rows.length, 450)
  assert.deepEqual(h.state, { newestUts: 450, oldestUts: 1, complete: true })
  const stored = await lines(h.dataPath)
  assert.equal(stored.length, 450)
  assert.equal(stored[0]!.uts, 450)
  assert.deepEqual(JSON.parse(await readFile(h.statePath, 'utf8')), h.state)

  // A reload reads the same thing back.
  const again = new History({ dataPath: h.dataPath, statePath: h.statePath, fetchPage: lf.fetchPage })
  await again.load()
  assert.equal(again.rows.length, 450)
  assert.deepEqual(again.state, h.state)
})

test('a failed backfill keeps what it has, with the checkpoint matching the data, and resumes', async () => {
  const f = await files()
  const lf = fakeLastfm(1000, 3)
  const h = new History({ ...f, fetchPage: lf.fetchPage, gapMs: 0, flushEvery: 10 })
  await h.load()
  await h.backfill()
  assert.equal(h.error, 'Last.fm: not reachable')
  const stored = await lines(f.dataPath)
  const st = JSON.parse(await readFile(f.statePath, 'utf8'))
  assert.equal(st.complete, false)
  assert.equal(st.oldestUts, stored.at(-1)!.uts) // never ahead of the data
  assert.equal(st.newestUts, stored[0]!.uts)

  const resumed = new History({ ...f, fetchPage: fakeLastfm(1000).fetchPage, gapMs: 0 })
  await resumed.load()
  await resumed.backfill()
  assert.equal(resumed.rows.length, 1000)
  assert.equal(resumed.state.complete, true)
})

test('update fetches only newer scrobbles; concurrent calls share one run', async () => {
  const f = await files()
  const h = new History({ ...f, fetchPage: fakeLastfm(300).fetchPage, gapMs: 0 })
  await h.load()
  await h.backfill()
  const later = fakeLastfm(305)
  h.fetchPage = later.fetchPage
  const [a, b] = [h.update(), h.update()]
  assert.equal(a, b)
  await a
  assert.equal(later.calls(), 1)
  assert.equal(h.rows.length, 305)
  assert.equal(h.state.newestUts, 305)
  assert.equal(h.state.complete, true)
  assert.deepEqual(
    encodeSince(h.rows, 300).rows.map((r) => r[0]),
    [305, 304, 303, 302, 301],
  )
})
