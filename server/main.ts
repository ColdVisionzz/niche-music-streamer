// niche sidecar: storage and Last.fm reads for the app. Caddy proxies /niche/*
// here. Nothing here talks to the library: matching happens in the browser.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { makeAuth } from './auth.ts'

const NAVIDROME = process.env.NAVIDROME_URL ?? 'http://navidrome:4533'
const PORT = Number(process.env.PORT ?? 3000)

const auth = makeAuth(NAVIDROME)

type Handler = (req: IncomingMessage, url: URL, match: RegExpMatchArray) => Promise<[number, unknown]>

const routes: Array<[method: string, path: RegExp, handler: Handler]> = [
  ['GET', /^\/niche\/health$/, async () => [200, { status: 'ok' }]],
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

  const [status, body] = await route[2](req, url, route[1]!)
  send(res, status, body)
  return status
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
