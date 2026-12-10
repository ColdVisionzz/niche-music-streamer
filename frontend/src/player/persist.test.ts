import { describe, expect, it, vi } from 'vitest'
import type { Song } from '../api/subsonic'
import type { Player } from './PlayerContext'
import { applySaved, parseSaved, snapshot } from './persist'

const song = (i: number) => ({ id: `s${i}`, title: `t${i}`, album: 'a', albumId: 'al', artist: 'x', duration: 100, path: '/m/x.flac', bitRate: 900 }) as Song
const songs = (n: number) => Array.from({ length: n }, (_, i) => song(i))

describe('snapshot', () => {
  it('keeps only the Song fields', () => {
    const s = snapshot('u', songs(3), 1, 42, false, 'all', 1)
    expect(s.songs[0]).toEqual({ id: 's0', title: 't0', album: 'a', albumId: 'al', artist: 'x', duration: 100, bitRate: 900 })
    expect(s).toMatchObject({ v: 1, user: 'u', index: 1, position: 42 })
  })

  it('caps a long queue to a window around the current track', () => {
    const mid = snapshot('u', songs(2000), 1000, 0, false, 'all', 1)
    expect(mid.songs).toHaveLength(500)
    expect(mid.songs[mid.index]?.id).toBe('s1000')
    const end = snapshot('u', songs(2000), 1990, 0, false, 'all', 1)
    expect(end.songs[end.index]?.id).toBe('s1990')
    expect(end.songs.at(-1)?.id).toBe('s1999')
    expect(snapshot('u', songs(2000), 3, 0, false, 'all', 1).index).toBe(3)
  })
})

describe('parseSaved', () => {
  const now = 100 * 24 * 3600_000
  const raw = (over: object = {}) => JSON.stringify({ ...snapshot('u', songs(3), 2, 30, false, 'one', now - 1000), ...over })

  it('reads a fresh save', () => {
    expect(parseSaved(raw(), 'u', now)).toMatchObject({ index: 2, position: 30, repeat: 'one' })
  })

  it('skips old, foreign, other-version and broken saves', () => {
    expect(parseSaved(raw({ at: now - 31 * 24 * 3600_000 }), 'u', now)).toBeNull()
    expect(parseSaved(raw(), 'other', now)).toBeNull()
    expect(parseSaved(raw({ v: 2 }), 'u', now)).toBeNull()
    expect(parseSaved(raw({ index: 3 }), 'u', now)).toBeNull()
    expect(parseSaved('{oops', 'u', now)).toBeNull()
    expect(parseSaved(null, 'u', now)).toBeNull()
  })
})

describe('applySaved', () => {
  const saved = snapshot('u', songs(3), 2, 30, true, 'off', 1)
  const fake = (restore?: unknown) =>
    ({ queue: [], repeat: 'all', restore, cycleRepeat: vi.fn(), toggleShuffle: vi.fn() }) as unknown as Player & { cycleRepeat: ReturnType<typeof vi.fn>; toggleShuffle: ReturnType<typeof vi.fn> }

  it('restores the queue, track and position, then steps repeat to match', () => {
    const restore = vi.fn()
    const p = fake(restore)
    expect(applySaved(p, saved)).toBe(true)
    expect(restore).toHaveBeenCalledWith(saved.songs, 2, 30)
    expect(p.cycleRepeat).toHaveBeenCalledTimes(2) // all → one → off
    expect(p.toggleShuffle).not.toHaveBeenCalled()
  })

  it('does nothing until the player can restore', () => {
    const p = fake()
    expect(applySaved(p, saved)).toBe(false)
    expect(p.cycleRepeat).not.toHaveBeenCalled()
  })
})
