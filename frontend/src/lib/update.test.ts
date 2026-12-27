import { describe, expect, it, vi } from 'vitest'
import { createUpdates, updateText, type Update } from './update'

function app() {
  let say: (m: object) => void = () => {}
  const tell = vi.fn()
  const updates = createUpdates({ tell, on: (t, cb) => (t === 'update' && (say = cb), () => {}) })
  return { updates, tell, say: (m: Update) => say(m) }
}

describe('updates', () => {
  it('asks for one found before the page was there', () => {
    expect(app().tell).toHaveBeenCalledWith('updates')
  })

  it('stays while the app restarts, and says when that failed', () => {
    const { updates, tell, say } = app()
    const heard = vi.fn()
    updates.subscribe(heard)
    say({ kind: 'app', version: '0.2.0', restart: true })
    expect(updates.get()).toMatchObject({ update: { version: '0.2.0' }, asked: false })
    updates.take()
    expect(tell).toHaveBeenLastCalledWith('update')
    expect(updates.get()?.asked).toBe(true)
    say({ kind: 'failed' })
    expect(updates.get()).toMatchObject({ update: { kind: 'failed' }, asked: false })
    expect(heard).toHaveBeenCalledTimes(3)
  })

  it('is gone once the download is opened, or with "later"', () => {
    const { updates, tell, say } = app()
    say({ kind: 'app', version: '0.2.0' })
    updates.take()
    expect(updates.get()).toBeNull()
    say({ kind: 'page' })
    updates.later()
    expect(updates.get()).toBeNull()
    expect(tell.mock.calls).toEqual([['updates'], ['update']])
  })

  it('ignores a kind from a newer app, and does without an app', () => {
    const { updates, say } = app()
    say({ kind: 'moon' } as unknown as Update)
    expect(updates.get()).toBeNull()
    expect(createUpdates(undefined).get()).toBeNull()
  })

  it('says what the button does', () => {
    expect(updateText({ kind: 'app', version: '0.2.0' }, false).button).toBe('get it')
    expect(updateText({ kind: 'app', version: '0.2.0', restart: true }, false).button).toBe('restart')
    expect(updateText({ kind: 'app', version: '0.2.0', restart: true }, true).button).toBeUndefined()
    expect(updateText({ kind: 'page' }, false).button).toBe('reload')
  })
})
