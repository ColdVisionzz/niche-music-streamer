// "Guess": ten songs a day, the same for everyone here. Each user's first result of a day, for the
// table everyone sees. Which songs they are is worked out by the client from the date.
import { HttpError } from './albums.ts'

export interface GuessScore {
  who: string
  score: number
  /** One character per song, right (1) or wrong (0). */
  marks: string
}
export interface GuessFile {
  version: 1
  /** By date, `2026-12-26`. */
  days: Record<string, GuessScore[]>
}
export const emptyGuessFile = (): GuessFile => ({ version: 1, days: {} })

const HOUR = 3600e3
/** Days kept, today among them. */
const KEEP = 7

/** A result as sent, or a 400. The date is the player's own, so a day either way of the server's is fine. */
export function guessResult(body: unknown, now: number): { day: string; score: number; marks: string } {
  const b = body as { day?: unknown; score?: unknown; marks?: unknown } | null
  const day = typeof b?.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(b.day) ? b.day : ''
  // NaN for a date that doesn't exist, which is not near either.
  if (!(Math.abs(Date.parse(day) + 12 * HOUR - now) <= 27 * HOUR)) throw new HttpError(400, 'that is not today')
  const marks = typeof b?.marks === 'string' && /^[01]{1,10}$/.test(b.marks) ? b.marks : ''
  const right = [...marks].filter((m) => m === '1').length
  if (!marks || !Number.isInteger(b!.score) || (b!.score as number) < 0 || (b!.score as number) > right * 100) throw new HttpError(400, 'expected { day, score, marks }')
  return { day, score: b!.score as number, marks }
}

/** The first result of a day counts: another changes nothing. */
export function putGuess(file: GuessFile, who: string, { day, score, marks }: ReturnType<typeof guessResult>, now: number) {
  const table = (file.days[day] ??= [])
  if (!table.some((s) => s.who === who)) table.push({ who, score, marks })
  // A day more than that: it may still be yesterday where someone plays.
  const oldest = new Date(now - KEEP * 24 * HOUR).toISOString().slice(0, 10)
  for (const d of Object.keys(file.days)) if (d < oldest) delete file.days[d]
}

export function forgetGuess(file: GuessFile, who: string) {
  for (const day of Object.keys(file.days)) file.days[day] = file.days[day]!.filter((s) => s.who !== who)
}
