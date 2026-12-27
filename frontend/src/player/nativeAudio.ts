// The desktop app's sound: Rust plays (desktop/audio), and these stand in for what the player has in
// a browser. A NativeAudio is an <audio> element to everyone who holds one: the same properties, and
// the same events in the same order. A NativeFeed is what GaplessFeed is with Media Source
// Extensions, for every format, not only MP3.
import { desktopApp } from '../lib/desktop'
import type { Native } from '../lib/native'
import type { GaplessFeed, Segment } from './gapless'

/** What the app says of a deck. `key` names one load of one song. */
export interface FromDeck {
  t: 'audio'
  e: 'playing' | 'waiting' | 'time' | 'ended' | 'length' | 'loaded' | 'failed' | 'gone'
  deck: number
  key?: number
  at?: number
  why?: string
}
export type Port = Pick<Native, 'tell' | 'on'>

let decks = 0
let keys = 0
/** Longest the clock runs on by itself between two words from the app, in seconds: it speaks five times a second. */
const COAST = 0.6

export class NativeAudio extends EventTarget {
  readonly dataset: Record<string, string | undefined> = {}
  readonly deck = decks++
  preload = 'auto'
  defaultPlaybackRate = 1
  paused = true
  ended = false
  error: { code: number; message: string } | null = null
  readyState = 0
  networkState = 0
  duration = NaN
  /** The song loaded, and where it starts on this element's time: 0, except in a feed's line of songs. */
  private lines = new Map<number, { start: number; end: number }>()
  private key = 0
  private url = ''
  /** The place last told, when, and whether it moves on from there. */
  private at = { key: 0, at: 0, when: 0, moving: false }
  /** A jump is under way: what the app says of the place is from before it. */
  private jumping = false
  private rate = 1
  private pitch = true
  private gain = 1
  private off: () => void
  /** A feed hears the news of its songs first. */
  feed?: (m: FromDeck) => void

  constructor(private port: Port) {
    super()
    this.off = port.on('audio', (m) => (m as FromDeck).deck === this.deck && this.hear(m as FromDeck))
  }

  // --- as an element ---

  get src() {
    return this.url
  }
  set src(url: string) {
    this.url = url
    this.load()
  }
  getAttribute = (name: string) => (name === 'src' && this.url ? this.url : null)
  removeAttribute(name: string) {
    if (name === 'src') this.url = ''
  }
  /** Drops what was there, without a `pause`, as an element does; fetches the new one if there is one. */
  load() {
    if (!this.url) {
      if (this.key) this.port.tell('close', { deck: this.deck })
      return this.reset()
    }
    // "#t=30" starts there.
    const [url, t] = this.url.split('#t=')
    this.begin(url!, Number(t) || 0)
  }

  /** Loads a song in place of all there was, at 0 on this element's time. Its key. */
  begin(url: string, at = 0): number {
    this.reset()
    this.key = ++keys
    this.lines.set(this.key, { start: 0, end: Infinity })
    this.at = { key: this.key, at, when: performance.now(), moving: false }
    this.networkState = 2
    // One that was closed is a new deck to the app: it starts at full volume.
    this.port.tell('volume', { deck: this.deck, gain: this.gain })
    this.port.tell('load', { deck: this.deck, key: this.key, url, at })
    this.playbackRate = this.defaultPlaybackRate
    this.say('loadstart')
    return this.key
  }
  private reset() {
    const had = this.key
    this.lines.clear()
    this.key = 0
    this.at = { key: 0, at: 0, when: 0, moving: false }
    this.paused = true
    this.ended = this.jumping = false
    this.error = null
    this.readyState = this.networkState = 0
    this.duration = NaN
    if (had) this.say('emptied')
  }

  async play() {
    if (this.error) throw new DOMException('', 'NotSupportedError')
    if (this.ended) this.currentTime = 0
    if (!this.paused) return
    this.paused = false
    this.say('play')
    if (this.readyState < 3) this.say('waiting')
    this.port.tell('play', { deck: this.deck })
  }
  pause() {
    if (this.paused) return
    this.settle()
    this.paused = true
    this.port.tell('pause', { deck: this.deck })
    this.say('timeupdate')
    this.say('pause')
  }

  get currentTime() {
    const { key, at, when, moving } = this.at
    const line = this.lines.get(key)
    if (!line) return 0
    const now = moving ? at + Math.min((performance.now() - when) / 1000, COAST) * this.rate : at
    // Only the app's word takes it into the next song.
    return Math.min(line.start + now, Number.isFinite(line.end) ? Math.max(line.start, line.end - (moving ? 0.001 : 0)) : Infinity)
  }
  set currentTime(t: number) {
    // The song on the line there.
    const lines = [...this.lines].reverse()
    const [key, line] = lines.find(([, l]) => l.start <= t) ?? lines.at(-1) ?? [0, { start: 0 }]
    this.jump(key, t - line.start)
  }
  /** To `at` seconds into one song. */
  jump(key: number, at: number) {
    if (!this.lines.has(key)) return
    this.at = { key, at: Math.max(0, at), when: performance.now(), moving: false }
    this.ended = false
    this.jumping = !this.paused
    this.port.tell('seek', { deck: this.deck, key, at: Math.max(0, at) })
    this.say('seeking')
    this.say('timeupdate')
  }

  get volume() {
    return this.gain
  }
  set volume(v: number) {
    this.gain = v
    this.port.tell('volume', { deck: this.deck, gain: v })
  }
  get playbackRate() {
    return this.rate
  }
  set playbackRate(rate: number) {
    this.settle()
    this.rate = rate
    this.speed()
  }
  get preservesPitch() {
    return this.pitch
  }
  set preservesPitch(on: boolean) {
    this.pitch = on
    this.speed()
  }
  private speed = () => this.port.tell('speed', { deck: this.deck, speed: this.rate, pitch: this.pitch })

  /** For good. */
  destroy() {
    this.off()
    this.port.tell('close', { deck: this.deck })
  }

  // --- for the feed ---

  /** A song behind the last one. */
  follow(url: string, start: number): number {
    const key = ++keys
    this.lines.set(key, { start, end: Infinity })
    this.port.tell('chain', { deck: this.deck, key, url })
    return key
  }
  /** The same song in place of itself, which the app no longer had. */
  again(key: number, url: string, at: number): number {
    const line = this.lines.get(key)!
    this.lines.clear()
    this.key = ++keys
    this.lines.set(this.key, line)
    this.at = { key: this.key, at, when: performance.now(), moving: false }
    this.port.tell('load', { deck: this.deck, key: this.key, url, at })
    if (!this.paused) this.port.tell('play', { deck: this.deck })
    return this.key
  }
  unfollow(key: number) {
    const start = this.lines.get(key)?.start ?? 0
    for (const [k, l] of this.lines) if (l.start > start) this.lines.delete(k)
    // It was in the next one already: this is the end of the line.
    if (!this.lines.has(this.at.key)) {
      this.at = { key, at: (this.lines.get(key)?.end ?? start) - start, when: 0, moving: false }
      this.ended = true
    }
    this.port.tell('unchain', { deck: this.deck, key })
  }
  setEnd(key: number, end: number) {
    const line = this.lines.get(key)
    if (line) line.end = end
  }
  /** Played, and never asked for again. */
  forget(key: number) {
    this.lines.delete(key)
  }

  // --- what the app says ---

  private hear(m: FromDeck) {
    // Of a song that was replaced since.
    if (m.key !== undefined && !this.lines.has(m.key)) return
    this.feed?.(m)
    const place = (moving: boolean) => (this.at = { key: m.key!, at: m.at!, when: performance.now(), moving })
    switch (m.e) {
      case 'length':
        if (m.key !== this.key) return
        if (!this.feed) this.setEnd(m.key, m.at!)
        this.duration = m.at!
        return this.ready(1)
      case 'playing':
        if (this.paused) return
        this.jumping = false
        place(true)
        this.ready(4)
        this.say('timeupdate')
        return this.say('playing')
      case 'time':
        if (this.paused || this.jumping) return
        place(true)
        return this.say('timeupdate')
      case 'waiting':
        if (this.paused) return
        this.settle()
        return this.say('waiting')
      case 'loaded':
        if (this.feed) return
        this.networkState = 1
        return this.say('suspend')
      case 'ended':
        if (this.paused) return
        this.settle()
        this.ended = true
        this.paused = true
        // The app's deck stands at its end; the next play is a new one.
        this.port.tell('pause', { deck: this.deck })
        this.say('timeupdate')
        this.say('pause')
        return this.say('ended')
      case 'failed':
        this.settle()
        if (this.feed) return
        this.networkState = 3
        this.error = { code: 2, message: m.why ?? '' }
        return this.say('error')
      case 'gone':
        if (!this.feed) this.key = this.again(m.key!, this.url.split('#t=')[0]!, this.at.at)
    }
  }
  /** The clock stands where it is now. */
  private settle() {
    const line = this.lines.get(this.at.key)
    if (line) this.at = { ...this.at, at: this.currentTime - line.start, when: performance.now(), moving: this.at.moving && !this.paused }
    this.at.moving = false
  }
  private ready(state: number) {
    if (this.readyState >= state) return
    const first = this.readyState < 1
    this.readyState = state
    if (first) {
      this.say('durationchange')
      this.say('loadedmetadata')
    }
    if (state >= 3) this.say('canplay')
  }
  /** Later, as an element's events come: whoever sets `src` and then listens still hears of it. */
  private say(type: string) {
    queueMicrotask(() => this.dispatchEvent(new Event(type)))
  }
}

/** What the player uses of a GaplessFeed. */
export type Feed = Pick<GaplessFeed, 'segments' | 'rate' | 'load' | 'chain' | 'unchain' | 'seek' | 'warm' | 'stop'>

export class NativeFeed implements Feed {
  /** On the element's time, in seconds. */
  readonly rate = 1
  private keys = new Map<Segment, number>()
  private all: Segment[] = []

  constructor(
    private el: NativeAudio,
    private port: Port,
    private onChange: (seg: Segment, error?: unknown) => void,
  ) {}

  /** The player takes the played ones off the front itself. */
  get segments() {
    return this.all
  }

  warm = (_id: string, url: string) => this.port.tell('warm', { url })

  async load(id: string, url: string, duration: number, at = 0) {
    this.stop()
    this.el.feed = (m) => this.hear(m)
    const seg = this.add(id, url, 0, duration)
    this.keys.set(seg, this.el.begin(url, at))
  }

  chain(id: string, url: string, duration: number): boolean {
    const last = this.all.at(-1)
    if (!last?.done) return false
    const seg = this.add(id, url, last.end, duration)
    this.keys.set(seg, this.el.follow(url, seg.start))
    return true
  }

  unchain(seg: Segment) {
    const gone = this.all.splice(this.all.indexOf(seg) + 1)
    if (!gone.length) return
    gone.forEach((s) => this.keys.delete(s))
    this.el.unfollow(this.keys.get(seg)!)
  }

  seek(seg: Segment, offset: number) {
    this.tidy()
    this.el.jump(this.keys.get(seg)!, offset)
  }

  stop() {
    this.el.feed = undefined
    this.all = []
    this.keys.clear()
  }

  private add(id: string, url: string, start: number, duration: number): Segment {
    this.tidy()
    const seg: Segment = { id, url, start, end: Infinity, origin: start, delay: 0, padding: 0, done: false, bytes: 0, audioAt: 0, duration }
    this.all.push(seg)
    return seg
  }
  private tidy() {
    for (const [s, key] of this.keys)
      if (!this.all.includes(s)) {
        this.keys.delete(s)
        this.el.forget(key)
      }
  }

  private hear(m: FromDeck) {
    const seg = this.all.find((s) => this.keys.get(s) === m.key)
    if (!seg) return
    if (m.e === 'length') seg.duration = m.at!
    else if (m.e === 'loaded') {
      seg.done = true
      this.el.setEnd(m.key!, (seg.end = seg.start + seg.duration))
      this.onChange(seg)
    } else if (m.e === 'gone') {
      // Everything behind it goes too; the player chains it again.
      for (const s of this.all.splice(this.all.indexOf(seg) + 1)) this.keys.delete(s)
      seg.done = false
      const at = this.el.currentTime - seg.start
      this.keys.set(seg, this.el.again(m.key!, seg.url, at))
    } else if (m.e === 'failed') {
      const i = this.all.indexOf(seg)
      // One that can't follow drops out; the player loads it afresh when its turn comes.
      if (i > 0) this.unchain(this.all[i - 1]!)
      this.onChange(seg, new Error(m.why))
    }
  }
}

/** An <audio> element, or in the desktop app what stands in for one. */
export const makeAudio = (): HTMLAudioElement => (desktopApp ? (new NativeAudio(desktopApp.port) as unknown as HTMLAudioElement) : new Audio())
