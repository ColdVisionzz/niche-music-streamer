import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { seededRng } from './radio'
import { matchCommands } from './commands'
import { pickAlbum } from './randomAlbum'

const NOW = 1_800_000_000
const DAY = 86400
const album = (id: string) => ({ id }) as Album

describe('pickAlbum', () => {
  // a: never played, b: a year ago, c: yesterday.
  const albums = ['a', 'b', 'c'].map(album)
  const last: Record<string, number | undefined> = { b: NOW - 365 * DAY, c: NOW - DAY }
  const lastPlay = (a: Album) => last[a.id]

  it('weighs never played ×3, not in 180 days ×2, else ×1', () => {
    const rng = seededRng(1)
    const n: Record<string, number> = { a: 0, b: 0, c: 0 }
    for (let i = 0; i < 600; i++) n[pickAlbum(albums, lastPlay, [], NOW, rng)!.id]!++
    expect(n.a! / 600).toBeCloseTo(3 / 6, 1)
    expect(n.b! / 600).toBeCloseTo(2 / 6, 1)
    expect(n.c! / 600).toBeCloseTo(1 / 6, 1)
  })

  it('never repeats the last ten picks, unless nothing else is left', () => {
    const many = Array.from({ length: 12 }, (_, i) => album(`x${i}`))
    const rng = seededRng(7)
    const recent: string[] = []
    for (let i = 0; i < 50; i++) {
      const id = pickAlbum(many, () => undefined, recent, NOW, rng)!.id
      expect(recent).not.toContain(id)
      recent.unshift(id)
      recent.length = Math.min(recent.length, 10)
    }
    expect(pickAlbum(albums, lastPlay, ['a', 'b', 'c'], NOW, () => 0)!.id).toBe('a')
    expect(pickAlbum([], lastPlay, [], NOW)).toBeUndefined()
  })

  it('has a command, and one that plays', () => {
    expect(matchCommands('random album')[0]!.command.id).toBe('random-album')
    expect(matchCommands('random album play')[0]!.command.id).toBe('random-album-play')
  })
})
