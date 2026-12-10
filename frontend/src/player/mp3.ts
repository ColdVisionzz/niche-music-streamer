// MP3 frames for gapless playback: where each frame starts, the encoder delay and
// padding from the LAME/Xing header, and a minimal fragmented MP4 wrapper for browsers whose
// Media Source Extensions take MP3 only inside MP4 (Firefox).

export interface FrameHeader {
  /** Bytes, header included. */
  length: number
  /** 1152 for MPEG-1, 576 for MPEG-2 and 2.5. */
  samples: number
  sampleRate: number
  channels: 1 | 2
  mpeg1: boolean
}

const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }

/** The layer III frame header at `i`, or null when there is none. */
export function frameHeader(b: Uint8Array, i: number): FrameHeader | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1]! & 0xe0) !== 0xe0) return null
  const version = (b[i + 1]! >> 3) & 3
  const layer = (b[i + 1]! >> 1) & 3
  const br = b[i + 2]! >> 4
  const sr = (b[i + 2]! >> 2) & 3
  if (version === 1 || layer !== 1 || br === 0 || br === 15 || sr === 3) return null
  const mpeg1 = version === 3
  const sampleRate = RATES[version]![sr]!
  const bitrate = (mpeg1 ? BITRATES_V1 : BITRATES_V2)[br]! * 1000
  return {
    length: Math.floor(((mpeg1 ? 144 : 72) * bitrate) / sampleRate) + ((b[i + 2]! >> 1) & 1),
    samples: mpeg1 ? 1152 : 576,
    sampleRate,
    channels: b[i + 3]! >> 6 === 3 ? 1 : 2,
    mpeg1,
  }
}

/** Encoder delay and padding in samples, from a Xing/Info frame's LAME extension; null if the frame is audio. */
export function gaplessInfo(b: Uint8Array, i: number, h: FrameHeader): { delay: number; padding: number } | null {
  const x = i + 4 + (h.mpeg1 ? (h.channels === 1 ? 17 : 32) : h.channels === 1 ? 9 : 17) // after the side info
  const tag = String.fromCharCode(b[x]!, b[x + 1]!, b[x + 2]!, b[x + 3]!)
  if (tag !== 'Xing' && tag !== 'Info') return null
  const flags = b[x + 7]!
  const o = x + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0)
  // LAME and ffmpeg (Lavc) write the same extension: 12-bit delay and padding at +21.
  if (o + 24 > i + h.length || !/^(LAME|Lavc|Lavf|GOGO|L3.9)/.test(String.fromCharCode(...b.subarray(o, o + 4))))
    return { delay: 0, padding: 0 }
  return { delay: (b[o + 21]! << 4) | (b[o + 22]! >> 4), padding: ((b[o + 22]! & 0x0f) << 8) | b[o + 23]! }
}

export interface Frame {
  at: number
  length: number
}

/**
 * Whole frames in `b`, and where the first incomplete one starts (`rest`: carry those bytes into
 * the next chunk). At the start of a file (`first`), a Xing/Info frame holds no audio: it is
 * left out and its gapless info returned. Bytes that are not a frame (a trailing ID3v1 or APE
 * tag) are skipped.
 */
export function splitFrames(b: Uint8Array, first: boolean) {
  const frames: Frame[] = []
  let header: FrameHeader | null = null
  let info: { delay: number; padding: number } | null = null
  let i = 0
  while (i + 4 <= b.length) {
    const h = frameHeader(b, i)
    // Resync: a header must be followed by another one (or the end of the bytes so far), so a
    // stray 0xFFE in a tag is not taken for a frame.
    if (!h || (i + h.length + 4 <= b.length && !frameHeader(b, i + h.length) && frames.length === 0)) {
      i++
      continue
    }
    if (i + h.length > b.length) break
    if (first) {
      first = false
      info = gaplessInfo(b, i, h)
      if (info) {
        header = h
        i += h.length
        continue
      }
    }
    header ??= h
    frames.push({ at: i, length: h.length })
    i += h.length
  }
  return { frames, rest: i, header, info }
}

// Fragmented MP4 with one MP3 track: just the boxes Firefox needs to play MP3 through MSE.
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u16 = (n: number) => [(n >> 8) & 255, n & 255]
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
const box = (type: string, ...parts: number[][]): number[] => {
  const body = parts.flat()
  return [...u32(8 + body.length), ...ascii(type), ...body]
}
const fullBox = (type: string, version: number, flags: number, ...parts: number[][]) => box(type, [version, ...u32(flags).slice(1)], ...parts)
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32)
// one-byte descriptor sizes; these stay far under 128 bytes.
const descriptor = (tag: number, body: number[]) => [tag, body.length, ...body]

/** ftyp + moov for frames like `h`, timed in samples (timescale = sample rate). */
export function initSegment(h: FrameHeader): Uint8Array<ArrayBuffer> {
  const sr = h.sampleRate
  // Object type 0x6B is MPEG-1 audio, 0x69 MPEG-2; stream type 5 (audio) << 2 | 1.
  const esds = fullBox('esds', 0, 0, descriptor(3, [...u16(1), 0, ...descriptor(4, [h.mpeg1 ? 0x6b : 0x69, 0x15, 0, 0, 0, ...u32(320000), ...u32(0)]), ...descriptor(6, [2])]))
  const mp4a = box('mp4a', [0, 0, 0, 0, 0, 0, ...u16(1), ...u32(0), ...u32(0), ...u16(h.channels), ...u16(16), ...u32(0), ...u32(sr * 65536)], esds)
  const empty = (type: string) => fullBox(type, 0, 0, u32(0))
  const stbl = box('stbl', fullBox('stsd', 0, 0, u32(1), mp4a), empty('stts'), empty('stsc'), fullBox('stsz', 0, 0, u32(0), u32(0)), empty('stco'))
  const minf = box('minf', empty('smhd'), box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))), stbl)
  const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(sr), u32(0), u16(0x55c4), u16(0)) // language "und"
  const hdlr = fullBox('hdlr', 0, 0, u32(0), ascii('soun'), u32(0), u32(0), u32(0), [0])
  const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(0), u32(0), u32(0), u16(0), u16(0), u16(0x100), u16(0), MATRIX, u32(0), u32(0))
  const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(sr), u32(0), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0), MATRIX, new Array(24).fill(0), u32(2))
  const trex = fullBox('trex', 0, 0, u32(1), u32(1), u32(h.samples), u32(0), u32(0))
  const ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isom'), ascii('iso6'), ascii('mp41'))
  return new Uint8Array([...ftyp, ...box('moov', mvhd, box('trak', tkhd, box('mdia', mdhd, hdlr, minf)), box('mvex', trex))])
}

/** moof + mdat for `frames` of `b`; `time` is the first frame's decode time in samples. */
export function fragment(b: Uint8Array, frames: Frame[], seq: number, time: number): Uint8Array<ArrayBuffer> {
  const tfhd = fullBox('tfhd', 0, 0x020000, u32(1)) // default-base-is-moof
  const tfdt = fullBox('tfdt', 1, 0, u32(Math.floor(time / 2 ** 32)), u32(time >>> 0))
  const moofSize = 8 + 16 + 8 + tfhd.length + tfdt.length + 20 + 4 * frames.length
  // Flags: data offset and a size per sample; the duration comes from trex.
  const trun = fullBox('trun', 0, 0x000201, u32(frames.length), u32(moofSize + 8), frames.flatMap((f) => u32(f.length)))
  const moof = box('moof', fullBox('mfhd', 0, 0, u32(seq)), box('traf', tfhd, tfdt, trun))
  const size = frames.reduce((n, f) => n + f.length, 0)
  const out = new Uint8Array(moof.length + 8 + size)
  out.set(moof)
  out.set([...u32(8 + size), ...ascii('mdat')], moof.length)
  let o = moof.length + 8
  for (const f of frames) {
    out.set(b.subarray(f.at, f.at + f.length), o)
    o += f.length
  }
  return out
}
