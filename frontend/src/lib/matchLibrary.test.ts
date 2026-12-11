import { describe, expect, it } from 'vitest'
import { levenshtein, oneEdit } from './matchLibrary'

describe('levenshtein', () => {
  it('counts edits, and stops at max + 1 once it is sure to be over', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3)
    expect(levenshtein('', 'abc')).toBe(3)
    expect(levenshtein('kitten', 'sitting', 3)).toBe(3)
    expect(levenshtein('kitten', 'sitting', 1)).toBe(2)
    expect(levenshtein('slowdive', 'slowdlve', 1)).toBe(1)
  })
})

describe('oneEdit', () => {
  it('agrees with levenshtein <= 1', () => {
    const words = ['', 'a', 'ab', 'ba', 'abc', 'abd', 'acb', 'abcd', 'xbc', 'bc', 'slowdive', 'slowdve', 'slowdivee', 'slowdlve', 'sl0wdive', 'wolsdive']
    for (const a of words) for (const b of words) expect(oneEdit(a, b)).toBe(levenshtein(a, b) <= 1)
  })
})
