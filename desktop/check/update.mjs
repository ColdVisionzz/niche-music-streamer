// Installs an older niche on this computer, lets it find a newer version, presses "restart" and looks
// whether the newer one runs then, still signed in. For Windows and macOS, on a throwaway machine: it
// deletes the installed niche and its data.
// usage: node update.mjs <the older one: setup.exe or niche.app> <folder with the newer one and latest.json> <folder for logs>
// The older one has to look for updates at http://127.0.0.1:5197/updates/latest.json.
import { execFileSync, spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const [older, newer, out] = process.argv.slice(2).map((p) => path.resolve(p))
const here = path.dirname(fileURLToPath(import.meta.url))
const win = process.platform === 'win32'
const id = 'io.github.coldvisionzz.niche'
const app = win ? path.join(process.env.LOCALAPPDATA, 'niche', 'niche.exe') : '/Applications/niche.app'
const data = win ? path.join(process.env.APPDATA, id) : path.join(os.homedir(), 'Library/Application Support', id)
const wanted = JSON.parse(fs.readFileSync(path.join(newer, 'latest.json'), 'utf8')).version
fs.mkdirSync(out, { recursive: true })

const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
const quietly = (cmd, ...args) => {
  try {
    return run(cmd, ...args)
  } catch {
    return ''
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const count = () => (win ? quietly('tasklist', '/FI', 'IMAGENAME eq niche.exe', '/NH') : quietly('pgrep', '-x', 'niche')).split('\n').filter((l) => /niche|^\d+$/.test(l)).length
const picture = (name) => !win && quietly('screencapture', '-x', path.join(out, `${name}.png`))
let bad = false
const ok = (what, is) => {
  console.log(`${is ? 'ok   ' : 'FAIL '} ${what}`)
  bad ||= !is
}

fs.rmSync(data, { recursive: true, force: true })
if (win) run(older, '/S')
else {
  fs.rmSync(app, { recursive: true, force: true })
  run('cp', '-R', older, app)
}
ok('the older one is installed', fs.existsSync(app))

// The frontend of this build with page.js in it, as if the server had had a newer one; and the server's address.
const web = path.join(data, 'web')
fs.cpSync(path.join(here, '../../frontend/dist'), web, { recursive: true })
fs.copyFileSync(path.join(here, 'page.js'), path.join(web, 'check.js'))
const edit = (file, from, to) => fs.writeFileSync(path.join(web, file), fs.readFileSync(path.join(web, file), 'utf8').replace(from, to))
edit('index.html', '</body>', '<script type="module" src="/check.js"></script></body>')
edit('shell.json', /"built":"[^"]*"/, '"built":"2099-01-01T00:00:00.000Z"')
fs.writeFileSync(path.join(data, 'server'), 'http://127.0.0.1:5197')

const said = []
const mock = spawn(process.execPath, [path.join(here, 'mock.mjs')], { env: { ...process.env, UPDATES: newer }, stdio: ['ignore', 'pipe', 'inherit'] })
mock.stdout.on('data', (d) => said.push(...String(d).split('\n').filter((l) => l.includes('{')).map((l) => JSON.parse(l.slice(l.indexOf('{'))))))
const until = async (f, seconds = 90) => {
  for (let i = 0; i < seconds * 2; i++, await sleep(500)) if (said.some(f)) return true
  return false
}

await sleep(1000)
const log = fs.openSync(path.join(out, 'app.log'), 'a')
if (win) spawn(app, { detached: true, stdio: ['ignore', log, log] }).unref()
else run('open', '--stdout', path.join(out, 'app.log'), '--stderr', path.join(out, 'app.log'), app)

ok('the older one starts', await until((m) => m.what === 'start' && m.version !== wanted))
ok('signs in and plays', await until((m) => m.what === 'now' && m.heard.time > 3))
picture('older')
ok('offers the newer one', await until((m) => m.what === 'updating' && m.notice.includes(wanted)))
ok('the newer one starts by itself', await until((m) => m.what === 'start' && m.version === wanted, 150))
ok('still signed in', said.some((m) => m.what === 'start' && m.version === wanted && !m.asked))
const at = said.length
if (!win) ok('plays', await until((m) => said.indexOf(m) > at && m.what === 'now' && m.heard.time > 3)) // GitHub's Windows has no sound device
await sleep(5000)
picture('newer')
ok('runs once', count() === 1)
ok('no errors on the page', !said.some((m) => m.what === 'ERROR'))
if (!win) ok('the signature holds', quietly('sh', '-c', `codesign --verify --deep --strict "${app}" && echo yes`) === 'yes')

if (win) quietly('taskkill', '/F', '/IM', 'niche.exe')
else quietly('osascript', '-e', 'tell application "niche" to quit')
mock.kill()
fs.writeFileSync(path.join(out, 'said.json'), said.map((m) => JSON.stringify(m)).join('\n'))
console.log('--- what the page said\n' + said.map((m) => JSON.stringify(m).slice(0, 300)).join('\n'))
console.log('--- what the app said\n' + fs.readFileSync(path.join(out, 'app.log'), 'utf8'))
process.exit(bad ? 1 : 0)
