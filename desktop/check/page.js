// Runs inside the app's page (check/mac.sh puts it there): signs in, plays an album, and reports what
// happens to mock.mjs. The app itself is the one that was built, with nothing changed.
const report = (what, more = {}) => fetch('/niche/_report', { method: 'POST', body: JSON.stringify({ what, ...more }) }).catch(() => {})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, f) => {
  for (let i = 0; i < 150; i++, await sleep(200)) if (f()) return f()
  throw new Error(`never: ${what}: ${document.body.innerText.slice(0, 200)}`)
}
const fill = (el, text) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const find = (css) => document.querySelector(css)
addEventListener('error', (e) => report('ERROR', { message: String(e.message) }))
addEventListener('unhandledrejection', (e) => report('ERROR', { message: `rejected: ${e.reason}` }))
document.addEventListener('visibilitychange', () => report('visibility', { is: document.visibilityState }))

try {
  await until('a page', () => find('input[type=password]') || find('main h1, main h2'))
  const asked = !!find('input[type=password]')
  await report('start', { address: location.href, agent: navigator.userAgent, version: NicheNative.desktop.version, built: (await (await fetch('/shell.json')).json()).built, asked })
  if (asked) {
    fill(find('input[autocomplete=username]'), 'owner')
    fill(find('input[type=password]'), 'x')
    find('button.btn').click()
    await until('home', () => find('main h1, main h2'))
    await report('signed in')
  }
  const heard = {}
  NicheNative.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    const k = m.t === 'audio' ? m.e : m.t
    heard[k] = (heard[k] ?? 0) + 1
  })
  // Search, and the page it leads to: WebKit once went straight back from there.
  await until('the search button', () => find('button[aria-keyshortcuts="/"]')).then((b) => b.click())
  fill(await until('the search field', () => find('dialog input')), 'velvet')
  await until('a result', () => find('dialog [role=option]'))
  find('dialog input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await sleep(1000)
  if (!/^#\/(artist|album)\//.test(location.hash)) throw new Error(`search led to ${location.hash || 'nowhere'}`)
  await report('searched', { address: location.hash })
  location.hash = '#/album/al1'
  const play = await until('a play button', () => [...document.querySelectorAll('main button')].find((b) => /^play/i.test(b.getAttribute('aria-label') || b.innerText)))
  play.click()
  let was = ''
  for (let i = 0; ; i++, await sleep(1000)) {
    if (document.title === was && i % 10) continue
    was = document.title
    // A newer version is on offer: yes, once this one has played a little.
    const yes = [...document.querySelectorAll('[role=status] button')].find((b) => /^(restart|reload|get it)$/.test(b.innerText))
    if (yes && heard.time > 8) {
      await report('updating', { notice: yes.closest('[role=status]').innerText })
      yes.click()
    }
    await report('now', { title: was, visible: document.visibilityState, letters: document.body.innerText.length, heard: { ...heard } })
  }
} catch (e) {
  report('ERROR', { message: String(e) })
}
