import { describe, expect, it } from 'vitest'
import { moveInQueue, queueWindow, restoreAt } from './queue'

const q = (index: number, original: string[] | null = null) => ({ queue: ['a', 'b', 'c', 'd', 'e'], index, original, loadId: 7 })
const at = (s: { queue: string[]; index: number }) => s.queue[s.index]

describe('moveInQueue', () => {
  it('moves a track from before the current one to after it, and index follows', () => {
    const s = moveInQueue(q(2), 0, 3)
    expect(s.queue).toEqual(['b', 'c', 'd', 'a', 'e'])
    expect(s.index).toBe(1)
    expect(at(s)).toBe('c')
  })

  it('moves a track from after the current one to before it', () => {
    const s = moveInQueue(q(2), 4, 0)
    expect(s.queue).toEqual(['e', 'a', 'b', 'c', 'd'])
    expect(at(s)).toBe('c')
  })

  it('leaves index alone for moves on one side of the current track', () => {
    expect(moveInQueue(q(2), 3, 4).index).toBe(2)
    expect(moveInQueue(q(2), 0, 1).index).toBe(2)
  })

  it('moves the current track, and index moves with it', () => {
    const s = moveInQueue(q(1), 1, 4)
    expect(s.queue).toEqual(['a', 'c', 'd', 'e', 'b'])
    expect(s.index).toBe(4)
  })

  it('handles the first and last positions', () => {
    expect(moveInQueue(q(0), 4, 0).queue).toEqual(['e', 'a', 'b', 'c', 'd'])
    expect(moveInQueue(q(0), 4, 0).index).toBe(1)
    expect(moveInQueue(q(4), 0, 4).queue).toEqual(['b', 'c', 'd', 'e', 'a'])
    expect(moveInQueue(q(4), 0, 4).index).toBe(3)
  })

  it('returns the same state for a move onto itself or out of range', () => {
    const s = q(2)
    expect(moveInQueue(s, 3, 3)).toBe(s)
    expect(moveInQueue(s, -1, 2)).toBe(s)
    expect(moveInQueue(s, 1, 5)).toBe(s)
  })

  it('with shuffle on, keeps the pre-shuffle order and the load id', () => {
    const original = ['e', 'd', 'c', 'b', 'a']
    const s = moveInQueue(q(2, original), 4, 1)
    expect(s.original).toBe(original)
    expect(s.loadId).toBe(7)
    expect(s.queue).toEqual(['a', 'e', 'b', 'c', 'd'])
    expect(at(s)).toBe('c')
  })
})

describe('queueWindow', () => {
  it('draws from the current track, or some played rows before it, to some rows after it', () => {
    expect(queueWindow(6300, 0, 0, 150)).toEqual({ start: 0, end: 151 })
    expect(queueWindow(6300, 500, 20, 150)).toEqual({ start: 480, end: 651 })
    expect(queueWindow(6300, 6299, 20, 150)).toEqual({ start: 6279, end: 6300 })
    expect(queueWindow(3, 1, 20, 150)).toEqual({ start: 0, end: 3 })
    expect(queueWindow(0, 0, 20, 150)).toEqual({ start: 0, end: 0 })
  })
})

describe('restoreAt', () => {
  // Remove row i with the current track at c, then undo as the queue list does: append, then move.
  const undo = (queue: string[], c: number, i: number) => {
    const rest = queue.filter((_, j) => j !== i)
    const index = i < c ? c - 1 : c
    const s = moveInQueue({ queue: [...rest, queue[i]!], index }, rest.length, restoreAt(index, i - c, rest.length))
    return { queue: s.queue, at: s.queue[s.index] }
  }
  const abc = ['a', 'b', 'c', 'd', 'e']

  it('puts a removed row back where it was, before or after the current track', () => {
    for (const i of [0, 1, 3, 4]) expect(undo(abc, 2, i)).toEqual({ queue: abc, at: 'c' })
    expect(undo(abc, 0, 4)).toEqual({ queue: abc, at: 'a' })
  })

  it('keeps its place from the current track when that moved on, within the queue', () => {
    expect(restoreAt(3, 1, 4)).toBe(4)
    expect(restoreAt(3, 2, 4)).toBe(4)
    expect(restoreAt(0, -3, 4)).toBe(0)
  })
})
