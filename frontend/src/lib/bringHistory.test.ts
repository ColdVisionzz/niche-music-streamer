import { describe, expect, it } from 'vitest'
import { csvRows, missingAlbums, onlyNew, parseHistory, timeOf } from './bringHistory'
import { unzipText } from './unzip'

const at = (iso: string) => Date.parse(iso) / 1000

describe('parseHistory', () => {
  it('reads Spotify’s extended history: the start, not the end, and only what counts', () => {
    const row = (over: object) => ({ ts: '2021-05-01T12:04:00Z', ms_played: 240_000, ip_addr: '1.2.3.4', master_metadata_track_name: 'Alison', master_metadata_album_artist_name: 'Slowdive', master_metadata_album_album_name: 'Souvlaki', ...over })
    const x = parseHistory('Streaming_History_Audio_2021_1.json', JSON.stringify([row({}), row({ ms_played: 29_999 }), row({ master_metadata_track_name: null, episode_name: 'a podcast' })]))!
    expect(x).toEqual({ via: 'spotify', plays: [{ uts: at('2021-05-01T12:00:00Z'), artist: 'Slowdive', album: 'Souvlaki', track: 'Alison' }], short: 1, other: 1 })
  })
  it('reads the short Spotify history, whose times have no zone', () => {
    const x = parseHistory('StreamingHistory_music_0.json', JSON.stringify([{ endTime: '2021-05-01 12:04', artistName: 'Slowdive', trackName: 'Alison', msPlayed: 240000 }]))!
    expect(x.plays).toEqual([{ uts: at('2021-05-01T12:00:00Z'), artist: 'Slowdive', album: '', track: 'Alison' }])
  })
  it('reads Last.fm exports: JSON with a list, the API’s shape, CSV with and without a header', () => {
    const want = [{ uts: at('2020-12-31T22:01:00Z'), artist: 'Low', album: 'Hey What', track: 'Days, Like "These"' }]
    const ms = want[0]!.uts * 1000
    for (const [name, text] of [
      ['a.json', JSON.stringify({ username: 'x', scrobbles: [{ artist: 'Low', album: 'Hey What', track: 'Days, Like "These"', date: ms }] })],
      ['b.json', JSON.stringify([[{ artist: { '#text': 'Low' }, album: { '#text': 'Hey What' }, name: 'Days, Like "These"', date: { uts: String(ms / 1000) } }]])],
      ['c.csv', 'Low,Hey What,"Days, Like ""These""",31 Dec 2020 22:01\n'],
      ['d.csv', `Artist;Album;AlbumId;Track;Date#x\r\nLow;Hey What;;"Days, Like ""These""";"${ms}"\r\n`],
      ['e.csv', `uts,utc_time,artist,artist_mbid,album,album_mbid,track,track_mbid\n"${ms / 1000}","31 Dec 2020, 22:01","Low","","Hey What","","Days, Like ""These""",""\n`],
    ] as const)
      expect(parseHistory(name, text), name).toMatchObject({ via: 'lastfm', plays: want })
  })
  it('reads ListenBrainz, a listen a line or in a list', () => {
    const l = { listened_at: 1_600_000_000, track_metadata: { artist_name: 'Low', track_name: 'Hey', release_name: 'Hey What' } }
    for (const text of [JSON.stringify([l]), `${JSON.stringify(l)}\n${JSON.stringify(l)}\n`]) expect(parseHistory('x.jsonl', text)).toMatchObject({ via: 'listenbrainz', other: 0 })
  })
  it('knows what it doesn’t know', () => {
    for (const text of ['hello', '{}', '[]', '[{"a":1}]', '[1,2]', 'null']) expect(parseHistory('x.json', text)).toBeNull()
    expect(parseHistory('x.csv', 'Low,Hey What,Hey,never\n')).toMatchObject({ plays: [], other: 1 })
  })
})

it('timeOf reads seconds, milliseconds and dates, UTC unless they say', () => {
  for (const v of [1_600_000_000, 1_600_000_000_000, '1600000000', '2020-09-13T12:26:40Z', '2020-09-13 12:26:40', '13 Sep 2020 12:26:40', '13 Sep 2020, 12:26:40', '2020-09-13T14:26:40+02:00']) expect(timeOf(v), String(v)).toBe(1_600_000_000)
  for (const v of ['', 'never', null, undefined]) expect(timeOf(v)).toBeNaN()
})

it('csvRows keeps line breaks inside quotes and skips empty lines', () => {
  expect(csvRows('a,"b\nc"\n\nd,e')).toEqual([['a', 'b\nc'], ['d', 'e']])
})

it('onlyNew drops repeats across files and what is here already, and keeps the one with an album', () => {
  const p = (uts: number, track: string, album = 'x') => ({ uts, artist: 'A', album, track })
  const got = onlyNew([[p(1030, 'one', '')], [p(1000, 'one'), p(5000, 'one'), p(2000, 'two'), p(3000, 'three')]], [{ ...p(2050, 'Two') }])
  expect(got).toEqual([p(1000, 'one'), p(3000, 'three'), p(5000, 'one')])
  // A short song three times over is three plays; the same second twice is one.
  expect(onlyNew([[p(1000, 'one'), p(1090, 'one'), p(1180, 'one'), p(1180, 'one')]], [])).toHaveLength(3)
})

it('missingAlbums lists albums, not songs on repeat, that the library lacks', () => {
  const p = (album: string, track: number) => ({ uts: 1, artist: 'A', album, track: `t${track}` })
  const plays = [...[1, 2, 3, 4].map((t) => p('gone', t)), ...[1, 2, 3, 4, 4].map((t) => p('here', t)), ...Array(9).fill(p('single', 1))]
  expect(missingAlbums(plays, (_, al) => al === 'here', 5)).toEqual([{ artist: 'A', album: 'gone', plays: 4 }])
})

describe('unzipText', () => {
  /** A zip as tools write it: local headers with data, then the directory. */
  async function zip(files: Array<[string, string, boolean]>) {
    const enc = new TextEncoder()
    const parts: Uint8Array[] = []
    const dir: Uint8Array[] = []
    let at = 0
    const push = (list: Uint8Array[], b: Uint8Array) => (list.push(b), b.length)
    for (const [name, text, pack] of files) {
      const n = enc.encode(name)
      const data = pack ? new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : enc.encode(text)
      const local = new DataView(new ArrayBuffer(30))
      local.setUint32(0, 0x04034b50, true)
      local.setUint16(26, n.length, true)
      local.setUint16(28, 3, true)
      const central = new DataView(new ArrayBuffer(46))
      central.setUint32(0, 0x02014b50, true)
      central.setUint16(10, pack ? 8 : 0, true)
      central.setUint32(20, data.length, true)
      central.setUint16(28, n.length, true)
      central.setUint32(42, at, true)
      push(dir, new Uint8Array(central.buffer))
      push(dir, n)
      at += push(parts, new Uint8Array(local.buffer)) + push(parts, n) + push(parts, new Uint8Array(3)) + push(parts, data)
    }
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(10, files.length, true)
    end.setUint32(12, dir.reduce((t, b) => t + b.length, 0), true)
    end.setUint32(16, at, true)
    return new Blob([...parts, ...dir, new Uint8Array(end.buffer)] as BlobPart[])
  }
  it('reads packed and plain files, and only those asked for', async () => {
    const z = await zip([['a/héllo.json', '[1]'.repeat(500), true], ['b.pdf', 'no', false], ['c.json', '[2]', false]])
    expect(await unzipText(z, (n) => n.endsWith('.json'))).toEqual([{ name: 'a/héllo.json', text: '[1]'.repeat(500) }, { name: 'c.json', text: '[2]' }])
  })
  it('says so when it is no zip', async () => {
    await expect(unzipText(new Blob(['hello there']), () => true)).rejects.toThrow(/can’t be read/)
  })
})
