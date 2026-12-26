import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyGuessFile, forgetGuess, guessResult, putGuess } from './guess.ts'

const now = Date.parse('2026-12-26T01:30:00Z')

test('a result has a date near today and a score its marks allow', () => {
  assert.deepEqual(guessResult({ day: '2026-12-26', score: 640, marks: '1111111000', x: 1 }, now), { day: '2026-12-26', score: 640, marks: '1111111000' })
  // Still yesterday to the west, tomorrow already to the east.
  guessResult({ day: '2026-12-25', score: 0, marks: '0' }, now)
  guessResult({ day: '2026-12-26', score: 0, marks: '0' }, Date.parse('2026-12-25T10:30:00Z'))
  for (const bad of [null, {}, { day: '2026-12-20', score: 0, marks: '0' }, { day: '2026-13-45', score: 0, marks: '0' }, { day: '2026-12-26', score: 101, marks: '1' }, { day: '2026-12-26', score: 1.5, marks: '1' }, { day: '2026-12-26', score: 0, marks: '00000000000' }, { day: '__proto__', score: 0, marks: '0' }])
    assert.throws(() => guessResult(bad, now), { status: 400 })
})

test('the first of a day counts, a week is kept', () => {
  const f = emptyGuessFile()
  const at = (day: string) => Date.parse(day + 'T12:00:00Z')
  const put = (who: string, day: string, score: number) => putGuess(f, who, { day, score, marks: '1' }, at(day))
  put('ann', '2026-12-01', 10)
  put('ann', '2026-12-01', 90)
  put('bob', '2026-12-01', 50)
  assert.deepEqual(f.days['2026-12-01'], [{ who: 'ann', score: 10, marks: '1' }, { who: 'bob', score: 50, marks: '1' }])
  forgetGuess(f, 'bob')
  assert.equal(f.days['2026-12-01']!.length, 1)
  put('ann', '2026-12-08', 1)
  assert.deepEqual(Object.keys(f.days), ['2026-12-01', '2026-12-08'])
  // By the calendar, not by how many days were played.
  put('ann', '2026-12-09', 1)
  assert.deepEqual(Object.keys(f.days), ['2026-12-08', '2026-12-09'])
})
