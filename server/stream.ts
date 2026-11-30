// Audio through the sidecar, without the MP3's leading ID3v2 tag. The tag holds
// embedded cover art (580 KB on average, up to 14 MB) that the browser must download before the
// first sound, and the app never uses it: covers come from getCoverArt. The tag is a fixed number
// of bytes at the start of the file, so the client sees a file of `total - skip` bytes and every
// range is shifted by `skip`. Audio bytes are untouched, the file on disk too.
// It relays Navidrome's own stream endpoint with the caller's credentials, like /niche/placeholders.
import { get, type IncomingMessage, type ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'

/** Bytes before the audio: the ID3v2 tag's 10-byte header, its body and a v2.4 footer. 0 without a tag. */
export function id3Skip(h: Uint8Array): number {
  if (h.length < 10 || h[0] !== 0x49 || h[1] !== 0x44 || h[2] !== 0x33) return 0 // "ID3"
  const size = ((h[6]! & 0x7f) << 21) | ((h[7]! & 0x7f) << 14) | ((h[8]! & 0x7f) << 7) | (h[9]! & 0x7f) // synchsafe
  return 10 + size + (h[5]! & 0x10 ? 10 : 0)
}

export type Shifted =
  | { status: 200 | 206; upstream?: string; length: number; range?: string }
  | { status: 416; range: string }

/**
 * The upstream range to ask for and what to answer, for a client that sees `total - skip` bytes.
 * Handles `bytes=a-` and `bytes=a-b`; anything else (none, suffix, multi-range) is the whole file.
 */
export function shiftRange(header: string | undefined, skip: number, total: number): Shifted {
  const size = total - skip
  const m = header?.trim().match(/^bytes=(\d+)-(\d*)$/)
  const start = Number(m?.[1])
  const end = Math.min(m?.[2] ? Number(m[2]) : size - 1, size - 1)
  if (!m || end < start) {
    if (m && start >= size) return { status: 416, range: `bytes */${size}` }
    return { status: 200, upstream: skip ? `bytes=${skip}-` : undefined, length: size }
  }
  return { status: 206, upstream: `bytes=${start + skip}-${end + skip}`, length: end - start + 1, range: `bytes ${start}-${end}/${size}` }
}

/** The total from `bytes a-b/total` (206), or Content-Length (200). */
function totalOf(res: IncomingMessage): number {
  const range = res.headers['content-range']
  return res.statusCode === 206 && range ? Number(range.split('/')[1]) : Number(res.headers['content-length'])
}

// A Subsonic error comes back as JSON or XML, with status 200.
const isAudio = (res: IncomingMessage) => (res.statusCode === 200 || res.statusCode === 206) && !/json|xml/.test(res.headers['content-type'] ?? '')

async function firstBytes(res: IncomingMessage, n: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let length = 0
  // Leaving the loop early destroys the response, so an upstream that ignored the range stops here.
  for await (const chunk of res as AsyncIterable<Buffer>) {
    chunks.push(chunk)
    if ((length += chunk.length) >= n) break
  }
  return Buffer.concat(chunks).subarray(0, n)
}

/** Sends the upstream body; a client that goes away (skip, seek) stops the upstream download too. */
function relay(up: IncomingMessage, res: ServerResponse) {
  pipeline(up, res).catch(() => {
    /* the client cancelled: expected on every skip and seek */
  })
}

// node:http rather than fetch, whose body timeout (300 s) would cut a stream paused for 5 minutes.
function upstream(url: string, range?: string): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => get(url, { headers: range ? { range } : {} }, resolve).on('error', reject))
}

export function createStreamRelay(navidrome: string, maxCached = 5000) {
  // Song id -> where its audio starts and the file's size. A retag changes both, which the next
  // request notices from upstream's total and corrects.
  const cache = new Map<string, { skip: number; total: number }>()

  // Some files carry two tags back to back (about 6% of a sample of this library), so look again
  // after each one; a few at most.
  async function probe(url: string): Promise<{ skip: number; total: number } | IncomingMessage> {
    let skip = 0
    let total = NaN
    for (let i = 0; i < 4; i++) {
      const res = await upstream(url, `bytes=${skip}-${skip + 9}`)
      if (!isAudio(res)) {
        if (i === 0) return res
        res.resume()
        break
      }
      total = totalOf(res)
      const more = id3Skip(await firstBytes(res, 10))
      if (!more || skip + more >= total) break
      skip += more
    }
    if (!Number.isFinite(total)) throw new Error('Navidrome sent no file size')
    return { skip, total }
  }

  function passThrough(up: IncomingMessage, res: ServerResponse): number {
    const status = up.statusCode ?? 502
    res.writeHead(status, { 'content-type': up.headers['content-type'] ?? 'application/octet-stream', 'cache-control': 'no-store' })
    relay(up, res)
    return status
  }

  /**
   * Answers a /niche/stream request; resolves with the status once the headers are sent, while
   * the body keeps flowing. Only u, t, s, v and c are taken from the caller, so this is no open proxy.
   */
  async function serve(params: URLSearchParams, range: string | undefined, res: ServerResponse): Promise<number> {
    const q = new URLSearchParams({ id: params.get('id') ?? '', format: 'raw' })
    for (const key of ['u', 't', 's', 'v', 'c']) q.set(key, params.get(key) ?? '')
    const url = `${navidrome}/rest/stream.view?${q}`
    const id = q.get('id')!

    for (let attempt = 0; ; attempt++) {
      let info = cache.get(id)
      if (!info) {
        const probed = await probe(url)
        if (!('skip' in probed)) return passThrough(probed, res)
        info = probed
        if (cache.size >= maxCached) cache.delete(cache.keys().next().value!)
        cache.set(id, info)
      }
      const shifted = shiftRange(range, info.skip, info.total)
      if (shifted.status === 416) {
        res.writeHead(416, { 'content-range': shifted.range, 'cache-control': 'no-store' })
        res.end()
        return 416
      }
      const up = await upstream(url, shifted.upstream)
      if (!isAudio(up)) return passThrough(up, res)
      if (totalOf(up) !== info.total && attempt === 0) {
        up.destroy()
        cache.delete(id) // the file changed since it was probed
        continue
      }
      res.writeHead(shifted.status, {
        'content-type': up.headers['content-type'] ?? 'application/octet-stream',
        'accept-ranges': 'bytes',
        'content-length': shifted.length,
        ...(shifted.range && { 'content-range': shifted.range }),
        'cache-control': 'no-store',
      })
      relay(up, res)
      return shifted.status
    }
  }

  return { serve }
}
