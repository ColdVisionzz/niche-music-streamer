import assert from 'node:assert/strict'
import { createServer, get, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createStreamRelay, id3Skip, shiftRange } from './stream.ts'

const header = (version: number, flags: number, size: number) =>
  Uint8Array.from([0x49, 0x44, 0x33, version, 0, flags, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f])

test('id3Skip: no tag, v2.3, v2.4 with a footer, other formats', () => {
  assert.equal(id3Skip(Uint8Array.from([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0, 0, 0])), 0)
  assert.equal(id3Skip(header(3, 0, 1000)), 1010)
  assert.equal(id3Skip(header(3, 0, 14_000_000)), 14_000_010) // synchsafe across all four bytes
  assert.equal(id3Skip(header(4, 0x10, 1000)), 1020)
  assert.equal(id3Skip(new TextEncoder().encode('fLaC\0\0\0\x22\x10\x00')), 0)
  assert.equal(id3Skip(new TextEncoder().encode('\0\0\0\x20ftypM4A ')), 0)
  assert.equal(id3Skip(Uint8Array.from([0x49, 0x44, 0x33])), 0) // too short to tell
})

test('shiftRange: open-ended, bounded, none, past the end', () => {
  // A 1000-byte file with a 100-byte tag: the client sees 900 bytes.
  assert.deepEqual(shiftRange('bytes=0-', 100, 1000), { status: 206, upstream: 'bytes=100-999', length: 900, range: 'bytes 0-899/900' })
  assert.deepEqual(shiftRange('bytes=500-', 100, 1000), { status: 206, upstream: 'bytes=600-999', length: 400, range: 'bytes 500-899/900' })
  assert.deepEqual(shiftRange('bytes=10-19', 100, 1000), { status: 206, upstream: 'bytes=110-119', length: 10, range: 'bytes 10-19/900' })
  assert.deepEqual(shiftRange('bytes=800-5000', 100, 1000), { status: 206, upstream: 'bytes=900-999', length: 100, range: 'bytes 800-899/900' })
  assert.deepEqual(shiftRange(undefined, 100, 1000), { status: 200, upstream: 'bytes=100-', length: 900 })
  assert.deepEqual(shiftRange(undefined, 0, 1000), { status: 200, upstream: undefined, length: 1000 })
  assert.deepEqual(shiftRange('bytes=900-', 100, 1000), { status: 416, range: 'bytes */900' })
  assert.deepEqual(shiftRange('bytes=0-1,5-9', 100, 1000), { status: 200, upstream: 'bytes=100-', length: 900 }) // multi-range
  assert.deepEqual(shiftRange('bytes=-100', 0, 1000), { status: 200, upstream: undefined, length: 1000 }) // suffix
})

// A fake Navidrome: /rest/stream.view serves FILES[id] with Range support, or a Subsonic error.
const TAG = 300
// Two tags back to back (200 + 100 bytes), as some files have, then the audio.
const file = Buffer.concat([Buffer.from(header(3, 0, 190)), Buffer.alloc(190, 0x41), Buffer.from(header(4, 0, 90)), Buffer.alloc(90, 0x42), Buffer.from([0xff, 0xfb]), Buffer.alloc(998, 0x55)])
let served: string[] = []
let closed = 0
function fakeNavidrome(): Promise<Server> {
  const server = createServer((req, res) => {
    const q = new URL(req.url!, 'http://x').searchParams
    served.push(`${q.get('id')} ${req.headers.range ?? '-'} ${[...q.keys()].sort().join(',')}`)
    if (q.get('t') !== 'good') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"subsonic-response":{"status":"failed"}}')
    if (q.get('id') === 'endless') {
      res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': `bytes 0-9/100000000` })
      res.on('close', () => closed++)
      return res.write(Buffer.alloc(10)) // the probe gets 10 bytes; the main request then streams for ever
    }
    const m = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
    if (!m) return res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': file.length }).end(file)
    const end = Math.min(m[2] ? Number(m[2]) : file.length - 1, file.length - 1)
    res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': `bytes ${m[1]}-${end}/${file.length}` }).end(file.subarray(Number(m[1]), end + 1))
  })
  return new Promise((r) => server.listen(0, () => r(server)))
}

async function withRelay(fn: (ask: (q: string, range?: string) => Promise<{ res: IncomingMessage; body: Buffer }>, port: number) => Promise<void>) {
  const nd = await fakeNavidrome()
  const relay = createStreamRelay(`http://localhost:${(nd.address() as AddressInfo).port}`)
  const front = createServer((req, res) => void relay.serve(new URL(req.url!, 'http://x').searchParams, req.headers.range, res))
  await new Promise<void>((r) => front.listen(0, r))
  const port = (front.address() as AddressInfo).port
  const ask = (q: string, range?: string) =>
    new Promise<{ res: IncomingMessage; body: Buffer }>((resolve, reject) =>
      get(`http://localhost:${port}/?${q}`, { headers: range ? { range } : {} }, async (res) => {
        const chunks: Buffer[] = []
        for await (const c of res) chunks.push(c as Buffer)
        resolve({ res, body: Buffer.concat(chunks) })
      }).on('error', reject),
    )
  served = []
  closed = 0
  try {
    await fn(ask, port)
  } finally {
    front.closeAllConnections()
    nd.closeAllConnections()
    front.close()
    nd.close()
  }
}

const AUTH = 'u=me&t=good&s=salt&v=1.16.1&c=test'

test('relay: the client gets the file without its tag, with ranges shifted', () =>
  withRelay(async (ask) => {
    const whole = await ask(`id=a&${AUTH}&extra=1`)
    assert.equal(whole.res.statusCode, 200)
    assert.equal(whole.res.headers['content-length'], String(file.length - TAG))
    assert.equal(whole.res.headers['accept-ranges'], 'bytes')
    assert.deepEqual(whole.body, file.subarray(TAG))
    assert.equal(whole.body[0], 0xff) // an MPEG frame sync, not "ID3"

    const open = await ask(`id=a&${AUTH}`, 'bytes=0-')
    assert.equal(open.res.statusCode, 206)
    assert.equal(open.res.headers['content-range'], `bytes 0-999/${file.length - TAG}`)
    assert.deepEqual(open.body, file.subarray(TAG))

    const bounded = await ask(`id=a&${AUTH}`, 'bytes=2-5')
    assert.equal(bounded.res.headers['content-range'], `bytes 2-5/${file.length - TAG}`)
    assert.deepEqual(bounded.body, file.subarray(TAG + 2, TAG + 6))

    const past = await ask(`id=a&${AUTH}`, 'bytes=1000-')
    assert.equal(past.res.statusCode, 416)
    assert.equal(past.res.headers['content-range'], `bytes */${file.length - TAG}`)

    // Probes for the song (one per tag, and one that finds the audio), then one upstream request per client request. Only the allowed
    // parameters reach Navidrome: `extra` does not.
    assert.deepEqual(served, [
      'a bytes=0-9 c,format,id,s,t,u,v',
      'a bytes=200-209 c,format,id,s,t,u,v',
      `a bytes=${TAG}-${TAG + 9} c,format,id,s,t,u,v`,
      `a bytes=${TAG}- c,format,id,s,t,u,v`,
      `a bytes=${TAG}-${file.length - 1} c,format,id,s,t,u,v`,
      `a bytes=${TAG + 2}-${TAG + 5} c,format,id,s,t,u,v`,
    ])
  }))

test('relay: a Subsonic error passes through unchanged', () =>
  withRelay(async (ask) => {
    const { res, body } = await ask('id=a&u=me&t=bad&s=salt')
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['content-type'], 'application/json')
    assert.match(body.toString(), /"failed"/)
  }))

test('relay: a client that goes away stops the upstream download', () =>
  withRelay(async (_ask, port) => {
    await new Promise<void>((resolve) => {
      const req = get(`http://localhost:${port}/?id=endless&${AUTH}`, (res) => res.once('data', () => req.destroy()))
      req.on('error', () => resolve())
      req.on('close', () => resolve())
    })
    for (let i = 0; i < 50 && closed < 2; i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(closed, 2) // the probe and the stream itself
  }))
