import { describe, expect, it, vi } from 'vitest'
import type { Song } from '../api/subsonic'
import { isManual, noted, noteOf, playNextFrom } from '../lib/queueOrigin'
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
  it('restores the queue, track and position, then steps repeat to match', () => {
    const p = { repeat: 'all' as const, restore: vi.fn(), cycleRepeat: vi.fn() }
    const saved = snapshot('u', songs(3), 2, 30, true, 'off', 1)
    applySaved(p, saved)
    expect(p.restore).toHaveBeenCalledWith(saved.songs, 2, 30)
    expect(p.cycleRepeat).toHaveBeenCalledTimes(2) // all → one → off
  })
})

it('what was queued by hand, and why a song was picked, is known after a reload', () => {
  const queue = songs(4)
  const put = (list: Song[]) => (queue.splice(2, 0, ...list), undefined)
  playNextFrom({ queue, playNext: put } as unknown as Player, [{ ...queue[3]!, id: 'hand' }])
  queue[4] = noted(queue[4]!, { why: 'like the last one' })
  const saved = parseSaved(JSON.stringify(snapshot('u', queue, 0, 0, false, 'all', 1)), 'u', 2)!
  let back: Song[] = []
  applySaved({ restore: (s: Song[]) => void (back = s), repeat: 'all', cycleRepeat: () => {} } as unknown as Player, saved)
  expect(back.map(isManual)).toEqual([false, false, true, false, false])
  expect(noteOf(back[4]!)?.why).toBe('like the last one')
})
