// niche sidecar: storage and Last.fm reads for the app. Caddy proxies /niche/*
// here. Nothing here talks to the library: matching happens in the browser.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { albumId, emptyAlbumFile, HttpError, rekey, snapshot, type AlbumFile, type Snapshot } from './albums.ts'
import { makeAuth } from './auth.ts'
import { JsonFile } from './store.ts'

const NAVIDROME = process.env.NAVIDROME_URL ?? 'http://navidrome:4533'
const PORT = Number(process.env.PORT ?? 3000)
const DATA = process.env.DATA_DIR ?? '/data'

const auth = makeAuth(NAVIDROME)

type Listened = Snapshot & { at: string }
const listened = new JsonFile<AlbumFile<Listened>>(join(DATA, 'listened.json'), emptyAlbumFile)

const MAX_BODY = 1 << 20

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

type Handler = (req: IncomingMessage, match: RegExpMatchArray) => Promise<[number, unknown]>

const ID = '([^/]+)'
const routes: Array<[method: string, path: RegExp, handler: Handler]> = [
  ['GET', /^\/niche\/health$/, async () => [200, { status: 'ok' }]],

  ['GET', /^\/niche\/listened$/, async () => [200, await listened.read()]],
  [
    'PUT',
    new RegExp(`^/niche/listened/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      const entry: Listened = { at: new Date().toISOString(), ...snapshot(await readJson(req)) }
      await listened.update((f) => void (f.albums[id] = entry))
      return [200, entry]
    },
  ],
  [
    'DELETE',
    new RegExp(`^/niche/listened/${ID}$`),
    async (_req, [, raw]) => {
      const id = albumId(raw!)
      await listened.update((f) => void delete f.albums[id])
      return [200, {}]
    },
  ],

  // An album id changed after a retag; the client found the new one by snapshot.
  [
    'POST',
    /^\/niche\/rekey$/,
    async (req) => {
      const moves = await readJson(req)
      let moved = 0
      await listened.update((f) => void (moved += rekey(f, moves)))
      return [200, { moved }]
    },
  ],
]

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<number> {
  const url = new URL(req.url ?? '/', 'http://niche')
  const found = routes.map(([m, re, h]) => [m, url.pathname.match(re), h] as const).filter(([, match]) => match)
  if (!found.length) return send(res, 404, { error: 'not found' }), 404
  const route = found.find(([m]) => m === req.method)
  if (!route) return send(res, 405, { error: 'method not allowed' }), 405

  const who = await auth(url.searchParams)
  if (who === 'unavailable') return send(res, 503, { error: 'cannot reach Navidrome to check credentials' }), 503
  if (who === 'denied') return send(res, 401, { error: 'unauthorised' }), 401

  try {
    const [status, body] = await route[2](req, route[1]!)
    send(res, status, body)
    return status
  } catch (err) {
    if (!(err instanceof HttpError)) throw err
    send(res, err.status, { error: err.message })
    return err.status
  }
}

createServer(async (req, res) => {
  const start = performance.now()
  // Log method, path (never the query: it holds the credentials), status and duration.
  const path = (req.url ?? '').split('?')[0]
  let status = 500
  try {
    status = await handle(req, res)
  } catch (err) {
    console.error(`${req.method} ${path} failed:`, err instanceof Error ? err.message : err)
    if (!res.headersSent) send(res, 500, { error: 'internal error' })
  }
  console.log(`${req.method} ${path} ${status} ${Math.round(performance.now() - start)}ms`)
}).listen(PORT, () => console.log(`niche listening on :${PORT}`))
