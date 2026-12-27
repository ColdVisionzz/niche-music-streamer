import { beforeEach, expect, it, vi } from 'vitest'
import { NativeAudio, type FromDeck, type Port } from './nativeAudio'
import { positionStore } from './position'

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }))

/** The desktop app's element, five seconds into a song. */
function playing() {
  let hear = (_: object) => {}
  let key = 0
  const port: Port = { tell: (t, body = {}) => void (t === 'load' && (key = (body as { key: number }).key)), on: (_, cb) => ((hear = cb as typeof hear), () => {}) }
  const el = new NativeAudio(port)
  const say = (e: FromDeck['e'], at: number) => hear({ t: 'audio', e, deck: el.deck, key, at })
  el.src = '/niche/stream?id=a'
  void el.play()
  say('length', 200)
  say('playing', 5)
  return { audio: el as unknown as HTMLAudioElement, say }
}

it('is the same at every read until the element says it moved', async () => {
  const { audio, say } = playing()
  const store = positionStore({ audio, trackStart: 0, waiting: null })
  const changed = vi.fn()
  const stop = store.subscribe(changed)
  await Promise.resolve()
  changed.mockClear()
  const before = store.get()
  vi.advanceTimersByTime(100)
  expect(audio.currentTime).toBeCloseTo(5.1) // the element itself runs on
  expect(store.get()).toBe(before)
  say('time', 5.2)
  await Promise.resolve()
  expect(changed).toHaveBeenCalledOnce()
  expect(store.get()).toBeCloseTo(5.2)
  stop()
  say('time', 5.4)
  await Promise.resolve()
  expect(changed).toHaveBeenCalledOnce()
})

it('catches up with what moved between the render and listening', () => {
  const { audio } = playing()
  const store = positionStore({ audio, trackStart: 2, waiting: null })
  expect(store.get()).toBeCloseTo(3)
  vi.advanceTimersByTime(100)
  store.subscribe(() => {})
  expect(store.get()).toBeCloseTo(3.1)
})
