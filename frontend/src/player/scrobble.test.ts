import { describe, expect, it } from 'vitest'
import { ScrobbleTracker, scrobbleThreshold } from './scrobble'

function setup() {
  const calls: Array<{ id: string; submission: boolean; startedAt: number }> = []
  let clock = 1_000
  const tracker = new ScrobbleTracker((id, submission, startedAt) => calls.push({ id, submission, startedAt }), () => clock)
  return { calls, tracker, setClock: (t: number) => (clock = t) }
}

// Simulates audio timeupdate events every 0.25 s from `from` to `to`.
function play(tracker: ScrobbleTracker, from: number, to: number) {
  for (let t = from; t <= to + 1e-9; t += 0.25) tracker.progress(t)
}

describe('scrobbleThreshold', () => {
  it('is half the track for short tracks', () => expect(scrobbleThreshold(200)).toBe(100))
  it('caps at 4 minutes for long tracks', () => expect(scrobbleThreshold(3600)).toBe(240))
})

describe('ScrobbleTracker', () => {
  it('sends now playing immediately on start', () => {
    const { calls, tracker } = setup()
    tracker.start('a', 200)
    expect(calls).toEqual([{ id: 'a', submission: false, startedAt: 1_000 }])
  })

  it('submits once after 50% of the track', () => {
    const { calls, tracker } = setup()
    tracker.start('a', 200)
    play(tracker, 0, 99.5)
    expect(calls.filter((c) => c.submission)).toHaveLength(0)
    play(tracker, 99.75, 150)
    expect(calls.filter((c) => c.submission)).toEqual([{ id: 'a', submission: true, startedAt: 1_000 }])
  })

  it('submits after 4 minutes on long tracks', () => {
    const { calls, tracker } = setup()
    tracker.start('long', 1200)
    play(tracker, 0, 239.5)
    expect(calls.some((c) => c.submission)).toBe(false)
    play(tracker, 239.75, 241)
    expect(calls.filter((c) => c.submission)).toHaveLength(1)
  })

  it('does not count seeking forward as listening', () => {
    const { calls, tracker } = setup()
    tracker.start('a', 200)
    play(tracker, 0, 10)
    tracker.seeked()
    play(tracker, 180, 199)
    expect(calls.some((c) => c.submission)).toBe(false)
    expect(tracker.listenedSeconds).toBeCloseTo(29, 5)
  })

  it('ignores a large position jump even without a seek event', () => {
    const { calls, tracker } = setup()
    tracker.start('a', 200)
    tracker.progress(1)
    tracker.progress(150)
    expect(calls.some((c) => c.submission)).toBe(false)
  })

  it('counts re-listening after seeking backwards', () => {
    const { calls, tracker } = setup()
    tracker.start('a', 100)
    play(tracker, 0, 30)
    tracker.seeked()
    play(tracker, 0, 21)
    expect(calls.filter((c) => c.submission)).toHaveLength(1)
  })

  it('counts short tracks after half of them too, once', () => {
    const { calls, tracker } = setup()
    tracker.start('skit', 12)
    play(tracker, 0, 5.5)
    expect(calls.filter((c) => c.submission)).toHaveLength(0)
    play(tracker, 5.75, 12)
    expect(calls.filter((c) => c.submission)).toEqual([{ id: 'skit', submission: true, startedAt: 1_000 }])
  })

  it('does not count a track of unknown length', () => {
    const { calls, tracker } = setup()
    tracker.start('odd', 0)
    play(tracker, 0, 30)
    expect(calls.some((c) => c.submission)).toBe(false)
  })

  it('starts fresh when the same track repeats', () => {
    const { calls, tracker, setClock } = setup()
    tracker.start('a', 100)
    play(tracker, 0, 100)
    setClock(5_000)
    tracker.start('a', 100)
    play(tracker, 0, 60)
    expect(calls).toEqual([
      { id: 'a', submission: false, startedAt: 1_000 },
      { id: 'a', submission: true, startedAt: 1_000 },
      { id: 'a', submission: false, startedAt: 5_000 },
      { id: 'a', submission: true, startedAt: 5_000 },
    ])
  })
})
