// Decides when to tell the server a track is "now playing" and when it counts as played.
// Rules (same as Last.fm): only tracks longer than 30 s scrobble, and a play counts after
// the listener has actually heard half the track or 4 minutes, whichever comes first.

export const MIN_SCROBBLE_DURATION = 30
export const MAX_THRESHOLD = 240
// Position jumps larger than this between two updates are treated as seeks, not listening.
const MAX_STEP = 10

export function scrobbleThreshold(duration: number): number {
  return Math.min(duration / 2, MAX_THRESHOLD)
}

export type ScrobbleSender = (id: string, submission: boolean, startedAt: number) => void

export class ScrobbleTracker {
  private id: string | null = null
  private duration = 0
  private listened = 0
  private lastPosition: number | null = null
  private submitted = false
  private startedAt = 0

  constructor(
    private send: ScrobbleSender,
    private now: () => number = Date.now,
  ) {}

  /** Call when a track starts from the beginning, including a repeat of the same track. */
  start(id: string, duration: number) {
    this.id = id
    this.duration = duration
    this.listened = 0
    this.lastPosition = 0
    this.submitted = false
    this.startedAt = this.now()
    this.send(id, false, this.startedAt)
  }

  /** Call on every audio timeupdate with the current position in seconds. */
  progress(position: number) {
    if (this.id === null) return
    if (this.lastPosition !== null) {
      const step = position - this.lastPosition
      if (step > 0 && step <= MAX_STEP) this.listened += step
    }
    this.lastPosition = position

    if (!this.submitted && this.duration > MIN_SCROBBLE_DURATION && this.listened >= scrobbleThreshold(this.duration)) {
      this.submitted = true
      this.send(this.id, true, this.startedAt)
    }
  }

  /** Call when the user seeks; the jump itself is not listening time. */
  seeked() {
    this.lastPosition = null
  }

  get listenedSeconds() {
    return this.listened
  }
}
