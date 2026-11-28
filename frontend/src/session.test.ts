import { describe, expect, it } from 'vitest'
import { migrateLegacyKeys } from './session'

function fakeStorage(init: Record<string, string>): Storage {
  const m = new Map(Object.entries(init))
  return {
    get length() {
      return m.size
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  }
}

describe('migrateLegacyKeys', () => {
  it('moves liner.* keys to niche.* and deletes the old ones', () => {
    const s = fakeStorage({ 'liner.session': '{"u":1}', 'liner.volume': '0.5', other: 'x' })
    migrateLegacyKeys(s)
    expect(s.getItem('niche.session')).toBe('{"u":1}')
    expect(s.getItem('niche.volume')).toBe('0.5')
    expect(s.getItem('liner.session')).toBeNull()
    expect(s.getItem('liner.volume')).toBeNull()
    expect(s.getItem('other')).toBe('x')
  })

  it('never overwrites an existing niche.* key', () => {
    const s = fakeStorage({ 'liner.albumSort': 'random', 'niche.albumSort': 'newest' })
    migrateLegacyKeys(s)
    expect(s.getItem('niche.albumSort')).toBe('newest')
    expect(s.getItem('liner.albumSort')).toBeNull()
  })
})
