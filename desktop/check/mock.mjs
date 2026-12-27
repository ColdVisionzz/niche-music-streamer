// A server for the app to talk to: the fake library of scripts/ui-harness.mjs, over HTTP, with short songs.
// What page.js reports is printed. usage: node mock.mjs [port]
// UPDATES=<folder> is served at /updates/, for update.mjs; SCREENS=<folder> as the server's own frontend.
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'

const harness = fs.readFileSync(new URL('../../scripts/ui-harness.mjs', import.meta.url), 'utf8')
const library = harness.slice(harness.indexOf('// --- fake library'), harness.indexOf('// --- browser'))
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'niche-mock-')), 'library.mjs')
fs.writeFileSync(file, `import zlib from 'zlib'\n${library}\nexport { rest, niche, png, wav, sendCall, noteCall, blendCall, GUESS, LATER }`)
const lib = await import(pathToFileURL(file))

const SECONDS = 12
const song = lib.wav(SECONDS, 44100, (t) => Math.sin(2 * Math.PI * 330 * t) * 0.2)
const short = (o) => JSON.stringify(o, (k, v) => (k === 'duration' ? SECONDS : k === 'suffix' ? 'wav' : v))
const start = Date.now()
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' }

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x')
    const json = (o, status = 200) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(short(o)))
    let body = ''
    for await (const c of req) body += c
    if (u.pathname === '/niche/_report') {
      console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(6)}s ${body}`)
      return json({})
    }
    const signed = u.searchParams.get('u') && u.searchParams.get('t')
    if (u.pathname.startsWith('/rest/')) {
      const endpoint = u.pathname.slice(6).replace(/\.view$/, '')
      if (!signed) return json({ 'subsonic-response': { status: 'failed', error: { code: 40, message: 'Wrong username or password' } } })
      if (endpoint === 'getCoverArt') return res.writeHead(200, { 'content-type': 'image/png' }), res.end(lib.png(u.searchParams.get('id') ?? ''))
      return json(lib.rest(endpoint, u.searchParams))
    }
    if (u.pathname.startsWith('/niche/')) {
      if (!signed) return json({ error: 'unauthorised' }, 401)
      const p = u.pathname.slice(7)
      if (p === 'stream') {
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
        const from = m ? +m[1] : 0
        const to = m?.[2] ? Math.min(+m[2], song.length - 1) : song.length - 1
        res.writeHead(m ? 206 : 200, { 'content-type': 'audio/wav', 'content-length': to - from + 1, ...(m && { 'content-range': `bytes ${from}-${to}/${song.length}` }) })
        return res.end(song.subarray(from, to + 1))
      }
      const said = body ? JSON.parse(body) : undefined
      if (p.startsWith('sends')) return json(lib.sendCall(req.method, p.slice(6), said))
      if (p.startsWith('notes')) return json(lib.noteCall(req.method, p.slice(6), u.searchParams, said))
      if (p.startsWith('blend')) return json(lib.blendCall(req.method, p, u.searchParams, said))
      if (p === 'rooms') return json({ rooms: [] })
      if (p === 'guess') return json({ days: lib.GUESS })
      if (p === 'later') return json({ version: 1, albums: lib.LATER })
      if (p === 'handoff') return json({})
      return json(lib.niche(p, u.searchParams))
    }
    for (const [at, dir] of [['/updates/', process.env.UPDATES], ['/', process.env.SCREENS]]) {
      if (!dir || !u.pathname.startsWith(at)) continue
      const file = path.join(dir, u.pathname.slice(at.length) || 'index.html')
      if (fs.existsSync(file)) return res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }), res.end(fs.readFileSync(file))
    }
    res.writeHead(404).end()
  })
  .listen(+process.argv[2] || 5197, '127.0.0.1', () => console.log('mock ready'))
