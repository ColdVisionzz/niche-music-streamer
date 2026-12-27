import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeAudio, NativeFeed, type FromDeck, type Port } from './nativeAudio'

function rig() {
  const sent: Array<Record<string, unknown> & { t: string }> = []
  const listeners: Array<(m: object) => void> = []
  const port: Port = { tell: (t, body = {}) => void sent.push({ t, ...body }), on: (_, cb) => (listeners.push(cb), () => void listeners.splice(listeners.indexOf(cb), 1)) }
  const el = new NativeAudio(port)
  const events: string[] = []
  for (const e of ['loadstart', 'loadedmetadata', 'canplay', 'play', 'playing', 'pause', 'waiting', 'seeking', 'timeupdate', 'suspend', 'ended', 'error', 'emptied']) el.addEventListener(e, () => events.push(e))
  const say = (e: FromDeck['e'], key: number, at?: number) => listeners.forEach((cb) => cb({ t: 'audio', e, deck: el.deck, key, at }))
  /** What was sent of one kind, without its deck. */
  const told = (t: string) => sent.filter((m) => m.t === t)
  const key = (t = 'load') => told(t).at(-1)!.key as number
  const heard = async () => (await Promise.resolve(), events.splice(0))
  return { el, port, sent, say, told, key, heard }
}

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }))

describe('NativeAudio, as an element', () => {
  it('plays a song with the events of an element, in their order', async () => {
    const { el, say, key, told, heard } = rig()
    el.src = '/niche/stream?id=a#t=30'
    expect(told('load')).toMatchObject([{ url: '/niche/stream?id=a', at: 30 }])
    void el.play()
    expect(await heard()).toEqual(['loadstart', 'play', 'waiting'])
    say('length', key(), 200)
    say('playing', key(), 30)
    expect(await heard()).toEqual(['loadedmetadata', 'canplay', 'timeupdate', 'playing'])
    expect([el.duration, el.paused, el.currentTime]).toEqual([200, false, 30])
    say('ended', key())
    expect(await heard()).toEqual(['timeupdate', 'pause', 'ended'])
    expect([el.paused, el.ended]).toEqual([true, true])
    void el.play() // from the top, as an element does
    expect(told('seek')).toMatchObject([{ at: 0 }])
    expect(el.ended).toBe(false)
  })
  it('runs on between two words from the app, but not for long, and stands when paused', () => {
    const { el, say, key } = rig()
    el.src = '/a'
    void el.play()
    say('playing', key(), 10)
    vi.advanceTimersByTime(200)
    expect(el.currentTime).toBeCloseTo(10.2)
    vi.advanceTimersByTime(5000)
    expect(el.currentTime).toBeCloseTo(10.6)
    el.playbackRate = 2
    say('time', key(), 12)
    vi.advanceTimersByTime(100)
    expect(el.currentTime).toBeCloseTo(12.2)
    el.pause()
    vi.advanceTimersByTime(300)
    say('time', key(), 12.4) // was under way
    expect(el.currentTime).toBeCloseTo(12.2)
  })
  it('shows the place jumped to until it is heard there', () => {
    const { el, say, key } = rig()
    el.src = '/a'
    void el.play()
    say('playing', key(), 10)
    el.currentTime = 100
    say('time', key(), 10.4)
    expect(el.currentTime).toBe(100)
    say('playing', key(), 100)
    vi.advanceTimersByTime(100)
    expect(el.currentTime).toBeCloseTo(100.1)
  })
  it('ignores what is said of a song it no longer has, and closes without one', async () => {
    const { el, say, key, told, heard } = rig()
    el.src = '/a'
    const old = key()
    el.src = '/b'
    say('failed', old)
    expect(el.error).toBeNull()
    void el.play()
    say('failed', key())
    expect(el.error).not.toBeNull()
    await expect(el.play()).rejects.toMatchObject({ name: 'NotSupportedError' })
    await heard()
    el.removeAttribute('src')
    el.load()
    expect(told('close')).toHaveLength(1)
    expect(await heard()).toEqual(['emptied'])
    expect([el.paused, el.error, el.getAttribute('src')]).toEqual([true, null, null])
  })
})

describe('NativeFeed', () => {
  function feeding() {
    const r = rig()
    const changed = vi.fn()
    const feed = new NativeFeed(r.el, r.port, changed)
    void feed.load('a', '/a', 100)
    void r.el.play()
    r.say('length', r.key(), 99.5)
    r.say('playing', r.key(), 0)
    return { ...r, feed, changed, a: r.key() }
  }
  it('lines up the next song once this one is here, and goes into it by the app’s word alone', () => {
    const { el, feed, changed, say, a, key } = feeding()
    expect(feed.chain('b', '/b', 50)).toBe(false)
    say('loaded', a)
    expect(changed).toHaveBeenCalledWith(feed.segments[0])
    expect(feed.chain('b', '/b', 50)).toBe(true)
    const next = feed.segments[1]!
    expect(next.start).toBe(99.5)
    say('time', a, 99.4)
    vi.advanceTimersByTime(500)
    expect(el.currentTime).toBeLessThan(next.start)
    say('time', key('chain'), 0.1)
    expect(el.currentTime).toBeCloseTo(99.6)
    feed.segments.splice(0, 1) // as the player does
    feed.seek(next, 20)
    expect(el.currentTime).toBeCloseTo(119.5)
  })
  it('drops what follows, and is at its end when that was playing', () => {
    const { el, feed, say, a, told, key } = feeding()
    say('loaded', a)
    feed.chain('b', '/b', 50)
    say('time', key('chain'), 0.1)
    feed.unchain(feed.segments[0]!)
    expect(told('unchain')).toMatchObject([{ key: a }])
    expect(feed.segments).toHaveLength(1)
    expect([el.ended, el.currentTime]).toEqual([true, 99.5])
  })
  it('loads a song again that the app has left, at the place asked for', () => {
    const { el, feed, say, a, told, key } = feeding()
    say('loaded', a)
    feed.chain('b', '/b', 50)
    feed.seek(feed.segments[0]!, 40)
    say('gone', a)
    expect(told('load').at(-1)).toMatchObject({ url: '/a', at: 40 })
    expect(told('play')).toHaveLength(2)
    expect(feed.segments.map((s) => [s.id, s.done])).toEqual([['a', false]])
    say('playing', key(), 40)
    expect(el.currentTime).toBeCloseTo(40)
  })
  it('tells of a failure: the next song leaves the line, this one stays', () => {
    const { feed, changed, say, a, key } = feeding()
    say('loaded', a)
    feed.chain('b', '/b', 50)
    const b = feed.segments[1]!
    say('failed', key('chain'))
    expect(changed).toHaveBeenLastCalledWith(b, expect.any(Error))
    expect(feed.segments).toHaveLength(1)
    say('failed', a)
    expect(changed).toHaveBeenLastCalledWith(feed.segments[0], expect.any(Error))
  })
})
