import { describe, expect, it, vi } from 'vitest'
import { SubsonicError } from '../api/subsonic'
import { Outbox, OUTBOX_KEY, type Unsent } from './outbox'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
const play = (n: number): Unsent => ({ id: `s${n}`, at: n * 1000, play: { uts: n, artist: 'a', album: 'b', track: `t${n}` } })
const gone = () => Promise.reject(new SubsonicError('Cannot reach the server', 'network'))

describe('Outbox', () => {
  it('sends a play to both and forgets it', async () => {
    const [count, store, storage] = [vi.fn(async () => {}), vi.fn(async () => {}), memory()]
    const box = new Outbox('u', { count, store }, storage)
    await box.add(play(1))
    expect(count).toHaveBeenCalledWith('s1', 1000)
    expect(store).toHaveBeenCalledWith(play(1).play)
    expect(storage.getItem(OUTBOX_KEY + 'u')).toBeNull()
  })

  it('keeps plays while the server is away, across a reload, then sends them oldest first', async () => {
    const storage = memory()
    const off = new Outbox('u', { count: gone, store: gone }, storage)
    await off.add(play(1))
    await off.add(play(2))
    off.stop()
    const store = vi.fn(async (_: unknown) => {})
    const back = new Outbox('u', { count: async () => {}, store }, storage)
    expect(back.waiting).toHaveLength(2)
    await back.flush()
    expect(store.mock.calls.map(([p]) => (p as { uts: number }).uts)).toEqual([1, 2])
    expect(back.waiting).toEqual([])
  })

  it('never counts twice what only one of the two took', async () => {
    const [count, storage] = [vi.fn(async () => {}), memory()]
    let up = false
    const box = new Outbox('u', { count, store: () => (up ? Promise.resolve() : gone()) }, storage)
    await box.add(play(1))
    up = true
    await box.flush()
    box.stop()
    expect(count).toHaveBeenCalledTimes(1)
    expect(box.waiting).toEqual([])
  })

  it('drops a play the server turned down, and keeps one it failed to write', async () => {
    const no = (code?: number) => () => Promise.reject(new SubsonicError('no', 'server', code))
    const box = new Outbox('u', { count: no(70), store: no(400) }, memory())
    await box.add(play(1))
    expect(box.waiting).toEqual([])
    const full = new Outbox('u', { count: async () => {}, store: (p) => (p.uts === 1 ? no()() : Promise.resolve()) }, memory())
    await full.add(play(1))
    await full.add(play(2)) // not held up by the first
    full.stop()
    expect(full.waiting.map((x) => x.id)).toEqual(['s1'])
  })

  it('sends a play added while others are on their way', async () => {
    const store = vi.fn(async () => {})
    const box = new Outbox('u', { count: async () => {}, store }, memory())
    await Promise.all([box.add(play(1)), box.add(play(2))])
    expect(store).toHaveBeenCalledTimes(2)
    expect(box.waiting).toEqual([])
  })
})
