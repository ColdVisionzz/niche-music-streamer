import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { rekeyMoves } from './albumState'

const al = (id: string, artist: string, name: string, year?: number): Album => ({ id, artist, name, year, songCount: 1, duration: 1 })

describe('rekeyMoves', () => {
  const library = [al('new1', 'Machine Girl', 'MG Ultra', 2024), al('keep', 'Björk', 'Debut', 1993), al('dupA', 'X', 'Same'), al('dupB', 'X', 'Same')]

  it('moves a stored id that left the library to the album that matches its snapshot', () => {
    const stored = { old1: { artist: 'Machine Girl', name: 'MG ULTRA (Deluxe)', year: 2024 }, keep: { artist: 'Björk', name: 'Debut' } }
    expect(rekeyMoves(stored, library)).toEqual([{ from: 'old1', to: 'new1' }])
  })

  it('leaves ambiguous and unmatched entries alone', () => {
    const stored = { gone: { artist: 'X', name: 'Same' }, lost: { artist: 'Nobody', name: 'Nothing' } }
    expect(rekeyMoves(stored, library)).toEqual([])
  })

  it('never moves onto an album that already has an entry', () => {
    const stored = { keep: { artist: 'Björk', name: 'Debut' }, old: { artist: 'Bjork', name: 'Debut' } }
    expect(rekeyMoves(stored, library)).toEqual([])
  })

  it('does nothing when every id is still in the library', () => {
    expect(rekeyMoves({ keep: { artist: 'Björk', name: 'Debut' } }, library)).toEqual([])
  })
})
