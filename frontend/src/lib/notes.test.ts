import { describe, expect, it } from 'vitest'
import type { Note } from '../api/niche'
import { parseNote, passing, STAYS } from './notes'

const at = (...times: number[]) => times.map((t) => ({ id: `n${t}`, at: t }) as Note)

describe('passing', () => {
  it('shows a note from its second on, for a while', () => {
    const notes = at(10)
    expect(passing(notes, 9.9)).toBeUndefined()
    expect(passing(notes, 10)?.id).toBe('n10')
    expect(passing(notes, 10 + STAYS)).toBeUndefined()
  })
  it('gives way to the next one', () => {
    expect(passing(at(10, 12), 13)?.id).toBe('n12')
  })
})

describe('parseNote', () => {
  it('takes a time in front, and only there', () => {
    expect(parseNote('2:14 this bass')).toEqual({ at: 134, text: 'this bass' })
    expect(parseNote(' this bass at 2:14 ')).toEqual({ at: null, text: 'this bass at 2:14' })
    expect(parseNote('2:14')).toEqual({ at: 134, text: '' })
    expect(parseNote('2:75 no time')).toEqual({ at: null, text: '2:75 no time' })
  })
})
