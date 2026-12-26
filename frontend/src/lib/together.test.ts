import { describe, expect, it } from 'vitest'
import type { RoomView } from '../api/niche'
import { comingUp, follow, names, type Local, lentRepeat, ownRepeat, turnRepeat } from './together'

const room = (r: Partial<RoomView> = {}): RoomView => ({ host: 'ann', song: 'a', position: 60, playing: true, next: ['b', 'c'], age: 1, guests: [], ...r })
const me = (l: Partial<Local> = {}): Local => ({ song: 'a', next: 'b', position: 60, duration: 200, playing: true, ...l })

describe('follow', () => {
  it('leaves a guest alone who is close enough, and moves one who is not', () => {
    expect(follow(room(), me({ position: 59 }))).toBe('none')
    expect(follow(room(), me({ position: 50 }))).toBe('seek')
    expect(follow(room(), me({ position: 70 }))).toBe('seek')
  })
  it('pauses and plays with the host, and keeps the place while paused', () => {
    expect(follow(room({ playing: false }), me())).toBe('pause')
    expect(follow(room({ playing: false }), me({ playing: false }))).toBe('none')
    expect(follow(room({ playing: false, position: 90 }), me({ playing: false }))).toBe('seek')
    expect(follow(room(), me({ playing: false }))).toBe('play')
  })
  it('plays the song the host picked', () => {
    expect(follow(room({ song: 'z' }), me())).toBe('load')
    expect(follow(room(), me({ song: undefined, next: undefined, position: 0, duration: 0, playing: false }))).toBe('load')
  })
  it('lets both players reach the next song by themselves', () => {
    expect(follow(room({ song: 'b', position: 1 }), me({ position: 197 }))).toBe('none') // the host was first
    expect(follow(room({ position: 199 }), me({ song: 'b', next: 'c', position: 1 }))).toBe('none') // the guest was
    expect(follow(room({ song: 'b', position: 1 }), me({ position: 100 }))).toBe('load') // the host skipped
    expect(follow(room({ position: 90 }), me({ song: 'b', next: 'c', position: 20 }))).toBe('load') // the guest skipped
  })
  it('plays on when the host goes quiet, and ignores a place past the end', () => {
    expect(follow(room({ age: 40, position: 100 }), me())).toBe('none')
    expect(follow(room({ position: 210 }), me({ position: 196 }))).toBe('none')
    // A paused host in the background reports once a minute, and is still paused.
    expect(follow(room({ age: 40, playing: false }), me())).toBe('pause')
  })
})

describe('repeat', () => {
  it('tells guests what the host will really play next', () => {
    const q = ['a', 'b', 'c'].map((id) => ({ id }))
    expect(comingUp(q, 1, 'off')).toEqual(['c'])
    expect(comingUp(q, 1, 'all')).toEqual(['c', 'a', 'b'])
    expect(comingUp(q, 1, 'one')).toEqual(['b', 'b'])
    expect(comingUp([], -1, 'all')).toEqual([])
  })
  it('does not chase the host around the loop of one song', () => {
    const loop = room({ next: ['a', 'a'], position: 1 })
    expect(follow(loop, me({ next: 'a', position: 198 }))).toBe('none')
    expect(follow({ ...loop, position: 198 }, me({ next: 'a', position: 1 }))).toBe('none')
    expect(follow({ ...loop, position: 100 }, me({ next: 'a', position: 1 }))).toBe('seek')
  })
})

describe('names', () => {
  it('reads as a sentence', () => {
    expect([names([]), names(['a']), names(['a', 'b']), names(['a', 'b', 'c']), names(['a', 'b', 'c', 'd'])]).toEqual(['', 'a', 'a and b', 'a, b and c', 'a, b and 2 more'])
  })
})

it("a guest's own repeat is kept over two rooms and turned back to", () => {
  const p = { repeat: 'all' as 'off' | 'all' | 'one', cycleRepeat: () => void (p.repeat = p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off') }
  const join = () => (lentRepeat(p.repeat), turnRepeat({ repeat: p.repeat, cycleRepeat: p.cycleRepeat }, 'off'))
  join()
  join()
  expect([p.repeat, ownRepeat()]).toEqual(['off', 'all'])
  turnRepeat({ repeat: p.repeat, cycleRepeat: p.cycleRepeat }, ownRepeat()!)
  lentRepeat(undefined)
  expect([p.repeat, ownRepeat()]).toEqual(['all', undefined])
})
