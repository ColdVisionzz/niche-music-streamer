import { describe, expect, it } from 'vitest'
import type { Handoff } from '../api/niche'
import type { Song } from '../api/subsonic'
import { deviceName, offerFrom } from './handoff'

const songs = new Map(['a', 'b', 'c'].map((id) => [id, { id, duration: 200 } as Song]))
const me = { device: 'laptop', name: 'mac', playedAt: 0 }
const now = 1_000_000_000
const last: Handoff = { device: 'phone', name: 'iphone', songs: ['a', 'b', 'a'], index: 2, position: 60, playing: false, age: 100 }

describe('offerFrom', () => {
  it('offers what another device played last, from where it stopped', () => {
    expect(offerFrom(last, me, songs, now)).toMatchObject({ where: 'your iphone', index: 2, position: 60, live: false })
  })
  it('counts on while it plays, for as long as it reports', () => {
    expect(offerFrom({ ...last, playing: true, age: 10 }, me, songs, now)).toMatchObject({ position: 70, live: true })
    expect(offerFrom({ ...last, playing: true, age: 600 }, me, songs, now)).toMatchObject({ position: 75, live: false })
    expect(offerFrom({ ...last, playing: true, position: 195, age: 10 }, me, songs, now)?.position).toBe(198)
  })
  it('has nothing from this device, nor older than what it played itself, nor without the song', () => {
    expect(offerFrom(undefined, me, songs, now)).toBeNull()
    expect(offerFrom({ ...last, device: 'laptop' }, me, songs, now)).toBeNull()
    expect(offerFrom(last, { ...me, playedAt: now - 50_000 }, songs, now)).toBeNull()
    expect(offerFrom({ ...last, songs: ['a', 'b', 'gone'] }, me, songs, now)).toBeNull()
  })
  it('closes up over songs that are gone', () => {
    expect(offerFrom({ ...last, songs: ['gone', 'b', 'c'] }, me, songs, now)).toMatchObject({ index: 1, songs: [{ id: 'b' }, { id: 'c' }] })
  })
  it('tells two of a kind apart', () => {
    expect(offerFrom({ ...last, name: 'mac' }, me, songs, now)?.where).toBe('another mac')
  })
})

it('deviceName', () => {
  expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iphone')
  expect(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ipad')
  expect(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac')
  expect(deviceName('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36')).toBe('android phone')
  expect(deviceName('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux pc')
})
