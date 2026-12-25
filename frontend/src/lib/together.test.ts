import { describe, expect, it } from 'vitest'
import type { RoomView } from '../api/niche'
import { follow, names, type Local } from './together'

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

describe('names', () => {
  it('reads as a sentence', () => {
    expect([names([]), names(['a']), names(['a', 'b']), names(['a', 'b', 'c']), names(['a', 'b', 'c', 'd'])]).toEqual(['', 'a', 'a and b', 'a, b and c', 'a, b and 2 more'])
  })
})
