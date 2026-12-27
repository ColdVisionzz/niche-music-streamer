import { describe, expect, it, vi } from 'vitest'
import { connectNative, NativeDownloadError } from './native'

function app() {
  const sent: Array<Record<string, unknown>> = []
  let hear: (e: { data: string }) => void = () => {}
  const n = connectNative({ postMessage: (m) => void sent.push(JSON.parse(m)), addEventListener: (_, cb) => void (hear = cb) })
  return { n, sent, say: (m: object) => hear({ data: JSON.stringify(m) }) }
}
const song = (id: string) => ({ id, title: id, url: '/niche/stream?id=' + id, covers: [] })
const on = () => new AbortController().signal

describe('the port to the Android app', () => {
  it('matches answers to their questions, and passes on why not', async () => {
    const { n, sent, say } = app()
    const [a, b] = [n.downloads(), n.connect('nowhere')]
    say({ t: 'reply', id: sent[1]!.id, error: 'nothing answers there' })
    say({ t: 'reply', id: sent[0]!.id, value: { s1: 5 } })
    await expect(a).resolves.toEqual({ s1: 5 })
    await expect(b).rejects.toThrow('nothing answers there')
  })
  it('tells how a download goes, also one that was done before anyone asked', async () => {
    const { n, say } = app()
    n.fetch([song('a'), song('b'), song('c')])
    say({ t: 'done', id: 'a', bytes: 10 })
    await expect(n.arrived('a', () => {}, on())).resolves.toBe(10)
    const part = vi.fn()
    const b = n.arrived('b', part, on())
    say({ t: 'progress', id: 'b', part: 0.5 })
    say({ t: 'progress', id: 'c', part: 0.1 })
    say({ t: 'failed', id: 'b', why: 'refused' })
    await expect(b).rejects.toEqual(new NativeDownloadError('refused'))
    expect(part.mock.calls).toEqual([[0.5]])
  })
  it('asks afresh after a failure, and stops waiting when told', async () => {
    const { n, say } = app()
    n.fetch([song('a')])
    say({ t: 'failed', id: 'a', why: 'network' })
    n.fetch([song('a')])
    const stop = new AbortController()
    const a = n.arrived('a', () => {}, stop.signal)
    stop.abort()
    await expect(a).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('passes on what other files listen for, and nothing it does not know', () => {
    const { n, say } = app()
    const cb = vi.fn()
    const off = n.on('audio', cb)
    say({ t: 'audio', e: 'time' })
    say({ t: 'news of a later app' })
    off()
    say({ t: 'audio', e: 'time' })
    expect(cb.mock.calls).toEqual([[{ t: 'audio', e: 'time' }]])
  })
})
