import { describe, expect, it, vi } from 'vitest'
import type { Client, Song } from '../api/subsonic'
import { getHearts, loadHearts, resetHearts, setHeart } from './hearts'
import { commands } from './commands'

const song = (id: string) => ({ id, title: id }) as Song

function fake(fail = false) {
  const calls: string[] = []
  const change = (what: string) => async (id: string) => {
    calls.push(`${what} ${id}`)
    if (fail) throw new Error('offline')
    return {}
  }
  const client = { credentials: { username: 'u' }, getStarred2: async () => [song('a')], star: change('star'), unstar: change('unstar') } as unknown as Client
  return { app: { client, notify: vi.fn() }, calls }
}

// The store is module state; the hook only reads it, so this drives it without React.
describe('hearts', () => {
  it('hearts and unhearts through the server, skipping no-op changes', async () => {
    const { app, calls } = fake()
    await loadHearts(app)
    await setHeart(song('a'), true)
    await setHeart(song('b'), true)
    await setHeart(song('a'), false)
    expect(calls).toEqual(['star b', 'unstar a'])
    resetHearts()
  })

  it('puts a failed change back and says so', async () => {
    const { app } = fake(true)
    await loadHearts(app)
    const going = setHeart(song('b'), true)
    expect(Object.keys(getHearts().songs!)).toEqual(['a', 'b']) // at once, before the server answers
    await going
    await setHeart(song('a'), false)
    expect(Object.keys(getHearts().songs!)).toEqual(['a'])
    expect(app.notify).toHaveBeenCalledTimes(2)
    expect(app.notify.mock.calls[0]).toEqual(['Couldn’t like “b”: offline', 'error'])
    resetHearts()
  })

  it('adds like and unlike commands', () => {
    expect(commands.map((c) => c.id)).toEqual(expect.arrayContaining(['like', 'unlike']))
  })
})
