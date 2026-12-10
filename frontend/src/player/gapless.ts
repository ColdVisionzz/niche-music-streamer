// Gapless playback: one <audio> element fed through Media Source Extensions. Each
// track's frames are placed end to end on one timeline, with the encoder delay and padding from
// its LAME header cut off by the append window, so one track flows into the next sample for
// sample. Measured on a split sine tone: no silent samples at a seam, against 8.7 ms (Chromium)
// and 12–15 ms (Firefox) with two elements handing over on `ended`.
import { fragment, initSegment, splitFrames, type FrameHeader } from './mp3'

export type Container = 'mpeg' | 'mp4'

const MP4 = 'audio/mp4; codecs="mp3"'

/**
 * The container this browser's MSE takes MP3 in: raw in Chromium, inside MP4 in Firefox. Null
 * elsewhere (iPhone Safari has no MediaSource), and the player keeps its two elements.
 * gated by engine, because the trimming offsets below were measured in these two only;
 * measure Safari on the tone bench before letting it in.
 */
export function gaplessContainer(): Container | null {
  if (typeof MediaSource === 'undefined' || typeof navigator === 'undefined') return null
  const ua = navigator.userAgent
  if (/Firefox\//.test(ua) && MediaSource.isTypeSupported(MP4)) return 'mp4'
  if (/Chrome\//.test(ua) && MediaSource.isTypeSupported('audio/mpeg')) return 'mpeg'
  return null
}

/**
 * Samples the decoder outputs before frame 0's audio. Chromium's MPEG parser drops them itself;
 * through MP4, Firefox plays them, so they are cut with the encoder delay.
 */
export const DECODER_DELAY: Record<Container, number> = { mpeg: 0, mp4: 529 }

/** Frames held back from each append, so the last one can be trimmed by the padding (up to 4095 samples). */
const HOLD = 4

export interface Segment {
  id: string
  url: string
  /** Where the track starts and ends on the element's timeline, in samples. End is Infinity until its last byte arrived. */
  start: number
  end: number
  /** Timeline position of the file's first audio frame, in samples (start minus the delays). */
  origin: number
  delay: number
  padding: number
  /** All bytes appended (the feed reached the end of the file). */
  done: boolean
  /** Bytes in the stream, and where its first audio frame starts. */
  bytes: number
  audioAt: number
  /** Seconds, from the library: for seeking ahead of what has arrived. */
  duration: number
}

/** The segment playing at `time` (seconds). */
export function segmentAt(segments: Segment[], time: number, rate: number): Segment | undefined {
  const t = Math.round(time * rate)
  for (let i = segments.length - 1; i > 0; i--) if (segments[i]!.start <= t) return segments[i]
  return segments[0]
}

/** Where a track's last sample lands: the padding is cut, but never past the frames that exist. */
export function segmentEnd(seg: Pick<Segment, 'start' | 'origin' | 'delay' | 'padding'>, frames: number, spf: number): number {
  return Math.min(seg.start + frames * spf - seg.delay - seg.padding, seg.origin + frames * spf)
}

/** The byte to fetch from, and the frame it begins, to play `offset` seconds into a track. */
export function seekPoint(seg: Pick<Segment, 'bytes' | 'audioAt' | 'duration'>, offset: number, spf: number, rate: number) {
  // linear in bytes, exact for CBR; a VBR track lands within a few seconds. The Xing TOC would fix it.
  const share = seg.duration > 0 ? Math.min(Math.max(offset / seg.duration, 0), 0.999) : 0
  const frames = (seg.duration * rate) / spf
  return { byte: seg.audioAt + Math.floor(share * (seg.bytes - seg.audioAt)), frame: Math.floor(share * frames) }
}

const once = (target: EventTarget, type: string) => new Promise<void>((r) => target.addEventListener(type, () => r(), { once: true }))
const WARM_BYTES = 64 * 1024
const EMPTY = new Uint8Array(new ArrayBuffer(0))

/** Sets the element's source to a MediaSource and feeds tracks into it, end to end. */
export class GaplessFeed {
  segments: Segment[] = []
  rate = 0
  private ms: MediaSource | null = null
  private sb: SourceBuffer | null = null
  private format: FrameHeader | null = null
  private feeds: Array<{ seg: Segment; abort: AbortController }> = []
  private seq = 1
  private ops: Promise<unknown> = Promise.resolve()
  private warmed = new Map<string, { head: Promise<Uint8Array<ArrayBuffer> | null>; abort: AbortController }>()

  constructor(
    private el: HTMLAudioElement,
    readonly container: Container,
    /** A feed finished (`seg.done`) or failed; the player re-reads `segments`. */
    private onChange: (seg: Segment, error?: unknown) => void,
  ) {}

  /** Fetches the first bytes of a song, so that loading it later plays without waiting for a round trip. */
  warm(id: string, url: string) {
    if (this.warmed.has(id)) return
    if (this.warmed.size >= 8) this.warmed.delete(this.warmed.keys().next().value!)
    const abort = new AbortController()
    const head = fetch(url, { signal: abort.signal, headers: { range: `bytes=0-${WARM_BYTES - 1}` } })
      .then(async (r) => (r.status === 206 ? new Uint8Array(await r.arrayBuffer()) : null))
      .catch(() => null)
    this.warmed.set(id, { head, abort })
  }

  /** Plays `id` on a new timeline, from `at` seconds into it. */
  async load(id: string, url: string, duration: number, at = 0) {
    this.stop()
    const ms = new MediaSource()
    this.ms = ms
    this.sb = null
    this.format = null
    this.segments = []
    const seg = this.add(id, url, 0, duration)
    const warm = at > 0 ? undefined : this.warmed.get(id)
    this.warmed.delete(id)
    this.el.src = URL.createObjectURL(ms)
    await once(ms, 'sourceopen')
    URL.revokeObjectURL(this.el.src)
    if (this.ms !== ms) return
    this.sb = ms.addSourceBuffer(this.container === 'mp4' ? MP4 : 'audio/mpeg')
    // MP4 frames are timed in samples from one second on, so a first track's delay (before 0) stays positive.
    if (this.container === 'mp4') this.sb.timestampOffset = -1
    // Only a head that has arrived. One still downloading would be slower than streaming afresh
    // (measured: 246 against 199 ms at 150 ms RTT, 3 Mbps), so it stops and leaves the line free.
    const ready = warm && (await Promise.race([warm.head, Promise.resolve(null)]))
    if (!ready) warm?.abort.abort()
    void this.feed(seg, 0, 0, ready ?? undefined, at)
  }

  /** Appends `id` right after the last track. False when it can't be yet: the last track is still arriving. */
  chain(id: string, url: string, duration: number): boolean {
    const last = this.segments.at(-1)
    if (!this.sb || !last?.done) return false
    void this.feed(this.add(id, url, last.end, duration))
    return true
  }

  /** Drops the tracks queued after `seg` (the queue changed, or one failed). */
  unchain(seg: Segment) {
    const gone = this.segments.splice(this.segments.indexOf(seg) + 1)
    if (!gone.length) return
    for (const f of this.feeds) if (gone.includes(f.seg)) f.abort.abort()
    this.feeds = this.feeds.filter((f) => !gone.includes(f.seg))
    if (Number.isFinite(seg.end)) void this.exec((sb) => this.ms!.duration > seg.end / this.rate && sb.remove(seg.end / this.rate, Infinity))
    if (seg.done) void this.endOfStream()
  }

  /** Seeks `offset` seconds into `seg`, fetching from the matching byte when that part isn't buffered. */
  seek(seg: Segment, offset: number) {
    const t = seg.start / this.rate + Math.max(0, offset)
    if (this.isBuffered(t)) this.el.currentTime = t
    else if (this.arriving(seg, t)) void this.exec(() => this.stretch(seg)).then(() => (this.el.currentTime = t))
    else void this.refeed(seg, offset)
  }

  stop() {
    for (const f of this.feeds) f.abort.abort()
    this.feeds = []
    this.ms = null
  }

  private add(id: string, url: string, start: number, duration: number): Segment {
    const seg: Segment = { id, url, start, end: Infinity, origin: start, delay: 0, padding: 0, done: false, bytes: 0, audioAt: 0, duration }
    this.segments.push(seg)
    return seg
  }

  private isBuffered(t: number) {
    const b = this.sb?.buffered
    if (b) for (let i = 0; i < b.length; i++) if (b.start(i) <= t && t < b.end(i) - 0.05) return true
    return false
  }

  /** Still downloading toward `t` from not far behind: wait for it rather than fetch again. */
  private arriving(seg: Segment, t: number) {
    const b = this.sb?.buffered
    if (seg.done || !b?.length || !this.feeds.some((f) => f.seg === seg)) return false
    const end = b.end(b.length - 1)
    return t >= end && t - end < 10
  }

  /** Restarts `seg` from the byte that `offset` seconds into it should be at. */
  private async refeed(seg: Segment, offset: number): Promise<void> {
    for (const f of this.feeds) f.abort.abort()
    this.feeds = []
    this.unchain(seg)
    seg.done = false
    seg.end = Infinity
    if (!this.format || !seg.bytes) return this.feed(seg, 0, 0, undefined, offset) // learns the frame size first
    const p = seekPoint(seg, offset, this.format.samples, this.rate)
    const at = (seg.origin + p.frame * this.format.samples) / this.rate
    await this.exec((sb) => this.ms!.duration > seg.start / this.rate && sb.remove(seg.start / this.rate, Infinity))
    await this.exec((sb) => {
      sb.appendWindowEnd = Infinity
      sb.appendWindowStart = Math.max(at, seg.start / this.rate)
      this.stretch(seg)
    })
    this.el.currentTime = Math.max(at, seg.start / this.rate)
    return this.feed(seg, p.byte, p.frame)
  }

  /**
   * A seek past what has arrived needs a duration that reaches it: for a raw MPEG stream
   * Chromium leaves it at Infinity, and then only the buffered part is seekable.
   */
  private stretch(seg: Segment) {
    const b = this.sb?.buffered
    const end = Math.max(seg.start / this.rate + seg.duration, b?.length ? b.end(b.length - 1) : 0)
    if (this.ms && (!Number.isFinite(this.ms.duration) || this.ms.duration < end)) this.ms.duration = end
  }

  /** Runs one SourceBuffer operation after the ones before it, and waits for it to finish. A feed's own ops pass its `signal`. */
  private exec(op: (sb: SourceBuffer) => unknown, signal?: AbortSignal): Promise<void> {
    const run = this.ops.then(async () => {
      const sb = this.sb
      if (!sb || !this.ms || this.ms.readyState === 'closed') return
      for (;;) {
        if (signal?.aborted) return
        try {
          op(sb)
          if (sb.updating) await once(sb, 'updateend')
          return
        } catch (err) {
          if (!(err instanceof DOMException && err.name === 'QuotaExceededError')) throw err
          await this.makeRoom(sb, signal)
        }
      }
    })
    this.ops = run.catch(() => {})
    return run
  }

  /** The buffer is full (about 11 MB in Chromium, 15 MB in Firefox): drop what was played, and wait for playback to move on. */
  private async makeRoom(sb: SourceBuffer, signal?: AbortSignal) {
    const t = this.el.currentTime
    if (sb.buffered.length && sb.buffered.start(0) < t - 10) {
      // Freed some: try again now. (Waiting here could wait for ever: the playhead may be stalled on this very append.)
      sb.remove(0, t - 10)
      await once(sb, 'updateend')
      return
    }
    const ms = this.ms
    // Or the feed was stopped (a seek elsewhere, a new track): it must not hold up the ops behind it.
    await new Promise<void>((resolve) => {
      const check = () => {
        if (this.el.currentTime < t + 5 && !this.el.seeking && this.ms === ms && !signal?.aborted) return
        this.el.removeEventListener('timeupdate', check)
        this.el.removeEventListener('seeking', check)
        signal?.removeEventListener('abort', check)
        resolve()
      }
      this.el.addEventListener('timeupdate', check)
      this.el.addEventListener('seeking', check)
      signal?.addEventListener('abort', check)
    })
  }

  /** Streams `seg` from byte `from` (where frame `frame0` begins) into the buffer. `seekTo`: refeed from there once the frame size is known. */
  private async feed(seg: Segment, from = 0, frame0 = 0, head?: Uint8Array<ArrayBuffer>, seekTo = 0): Promise<void> {
    const abort = new AbortController()
    this.feeds.push({ seg, abort })
    const ms = this.ms
    const live = () => !abort.signal.aborted && this.ms === ms
    const open = (start: number) =>
      fetch(seg.url, { signal: abort.signal, headers: start ? { range: `bytes=${start}-` } : {} }).then((res) => {
        if (!res.ok || !res.body || (start && res.status !== 206) || /json|xml/.test(res.headers.get('content-type') ?? ''))
          throw new Error(`stream: HTTP ${res.status}`)
        const range = res.headers.get('content-range')
        seg.bytes = range ? Number(range.split('/')[1]) : Number(res.headers.get('content-length'))
        return res.body.getReader()
      })
    // A warmed head is appended at once, while the rest is requested.
    const whole = head && head.length < WARM_BYTES
    const rest = whole ? null : open(from + (head?.length ?? 0))
    rest?.catch(() => {})
    let reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | null = null
    let carry: Uint8Array<ArrayBuffer> = EMPTY
    let first = from === 0
    let frame = frame0
    try {
      for (let done = false; !done; ) {
        let chunk: Uint8Array<ArrayBuffer> | undefined
        if (head) [chunk, head] = [head, undefined]
        else if (whole) done = true
        else {
          reader ??= await rest!
          const r = await reader.read()
          ;[done, chunk] = [r.done, r.value]
        }
        if (!live()) return
        const b = chunk ? concat(carry, chunk) : carry
        const split = splitFrames(b, first)
        if (first && split.header) {
          first = false
          await this.begin(seg, split.header, split.info, split.frames[0]?.at ?? split.rest)
          if (seekTo > 0 && live()) {
            abort.abort()
            return this.refeed(seg, seekTo)
          }
        }
        if (!this.format) {
          if (done) throw new Error('stream: no MP3 frames')
          carry = b
          continue
        }
        const n = done ? split.frames.length : Math.max(0, split.frames.length - HOLD)
        const frames = split.frames.slice(0, n)
        const last = frames.at(-1)
        carry = done ? EMPTY : b.slice(last ? last.at + last.length : (split.frames[0]?.at ?? split.rest))
        const spf = this.format.samples
        if (done) {
          seg.end = segmentEnd(seg, frame + n, spf)
          await this.exec((sb) => (sb.appendWindowEnd = seg.end / this.rate), abort.signal)
        }
        if (!n || !live()) continue
        const at = seg.origin + frame * spf
        await this.exec((sb) => {
          if (this.container === 'mp4') sb.appendBuffer(fragment(b, frames, this.seq++, this.rate + at))
          else {
            // Set on every append: Chromium carries the offset over in microseconds, which drifts a sample within minutes.
            sb.timestampOffset = at / this.rate
            sb.appendBuffer(b.subarray(frames[0]!.at, last!.at + last!.length))
          }
        }, abort.signal)
        frame += n
      }
      if (!live()) return
      seg.done = true
      this.feeds = this.feeds.filter((f) => f.abort !== abort)
      if (this.segments.at(-1) === seg) await this.endOfStream()
      this.onChange(seg)
    } catch (err) {
      if (!live()) return
      this.feeds = this.feeds.filter((f) => f.abort !== abort)
      // A track that can't follow (another format, a failed request) drops out; the player loads it afresh later.
      const i = this.segments.indexOf(seg)
      if (i > 0) this.unchain(this.segments[i - 1]!)
      this.onChange(seg, err)
    }
  }

  /** A track's first frame: its format, its delays, and the append window opening at its start. */
  private async begin(seg: Segment, h: FrameHeader, info: { delay: number; padding: number } | null, audioAt: number) {
    if (!this.format) {
      this.format = h
      this.rate = h.sampleRate
      if (this.container === 'mp4') await this.exec((sb) => sb.appendBuffer(initSegment(h)))
    } else if (!sameFormat(this.format, h)) throw new Error('stream: another sample rate or channel count')
    seg.delay = info?.delay ?? 0
    seg.padding = info?.padding ?? 0
    seg.origin = seg.start - seg.delay - DECODER_DELAY[this.container]
    seg.audioAt = audioAt
    await this.exec((sb) => {
      sb.appendWindowEnd = Infinity
      sb.appendWindowStart = seg.start / this.rate
    })
  }

  private async endOfStream() {
    await this.ops
    if (this.ms?.readyState === 'open' && !this.sb?.updating) this.ms.endOfStream()
  }
}

const sameFormat = (a: FrameHeader, b: FrameHeader) => a.sampleRate === b.sampleRate && a.channels === b.channels && a.mpeg1 === b.mpeg1

function concat(a: Uint8Array<ArrayBuffer>, b: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (!a.length) return b
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}
