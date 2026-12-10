import { describe, expect, it } from 'vitest'
import { activeLine, GAP, pickLyrics } from './lrc'

const plain = { lang: 'eng', synced: false, line: [{ value: 'one' }, { value: 'two' }] }
const synced = { lang: 'xxx', synced: true, line: [{ start: 3000, value: 'b' }, { start: 1000, value: 'a' }, { start: 5000, value: ' ' }] }

describe('pickLyrics', () => {
  it('prefers synced lyrics, sorted, with blank lines as a gap', () => {
    expect(pickLyrics([plain, synced])).toEqual({
      synced: true,
      lines: [
        { start: 1000, text: 'a' },
        { start: 3000, text: 'b' },
        { start: 5000, text: GAP },
      ],
    })
  })

  it('a positive offset shows lines sooner', () => {
    expect(pickLyrics([{ ...synced, offset: 1500 }])!.lines.map((l) => l.start)).toEqual([0, 1500, 3500])
  })

  it('prefers the asked language among equals; plain text passes through', () => {
    const other = { ...plain, lang: 'fra', line: [{ value: 'un' }] }
    expect(pickLyrics([other, plain], 'en')!.lines).toEqual([{ text: 'one' }, { text: 'two' }])
    // Some servers leave the language out.
    expect(pickLyrics([{ ...plain, lang: undefined as unknown as string }], 'en')!.lines).toHaveLength(2)
    expect(pickLyrics([other, plain])!.lines).toEqual([{ text: 'un' }])
  })

  it('nothing when there are no words', () => {
    expect(pickLyrics([])).toBeUndefined()
    expect(pickLyrics([{ lang: 'eng', synced: true, line: [{ start: 0, value: '' }] }, { lang: 'eng', synced: false }])).toBeUndefined()
  })
})

describe('activeLine', () => {
  const lines = [{ start: 1000, text: 'a' }, { start: 3000, text: 'b' }, { start: 5000, text: 'c' }]
  it('is the last line started, -1 before the first', () => {
    expect([0, 999, 1000, 2999, 3000, 9999].map((t) => activeLine(lines, t))).toEqual([-1, -1, 0, 0, 1, 2])
    expect(activeLine([], 5)).toBe(-1)
  })
})
