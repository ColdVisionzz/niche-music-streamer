import { describe, expect, it } from 'vitest'
import { fragment, frameHeader, initSegment, splitFrames } from './mp3'

// MPEG-1 layer III, 320 kbps, 44.1 kHz, stereo: 1044-byte frames.
const HEADER = [0xff, 0xfb, 0xe0, 0x00]
const frame = () => [...HEADER, ...new Array(1040).fill(0x11)]

/** An Info frame like LAME/ffmpeg write: frames, bytes, TOC and quality fields, then the LAME extension. */
function infoFrame(delay: number, padding: number) {
  const f = frame()
  const x = 4 + 32
  f.splice(x, 8, ...[...'Info'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0x0f)
  const o = x + 8 + 4 + 4 + 100 + 4
  f.splice(o, 4, ...[...'Lavc'].map((c) => c.charCodeAt(0)))
  f[o + 21] = delay >> 4
  f[o + 22] = ((delay & 0x0f) << 4) | (padding >> 8)
  f[o + 23] = padding & 0xff
  return f
}

describe('frameHeader', () => {
  it('reads length, samples and rate', () => {
    expect(frameHeader(new Uint8Array(HEADER), 0)).toEqual({ length: 1044, samples: 1152, sampleRate: 44100, channels: 2, mpeg1: true })
  })
  it('MPEG-2 at 24 kHz, mono, padded: 576 samples', () => {
    // version 2 (0b10), layer III, 64 kbps (index 8), 24 kHz (index 1), padding bit, mono
    const h = frameHeader(new Uint8Array([0xff, 0xf3, 0x86, 0xc0]), 0)
    expect(h).toEqual({ length: Math.floor((72 * 64000) / 24000) + 1, samples: 576, sampleRate: 24000, channels: 1, mpeg1: false })
  })
  it('rejects tag bytes and free-format frames', () => {
    expect(frameHeader(new Uint8Array([0x49, 0x44, 0x33, 0x04]), 0)).toBeNull()
    expect(frameHeader(new Uint8Array([0xff, 0xfb, 0x00, 0x00]), 0)).toBeNull()
  })
})

describe('splitFrames', () => {
  const file = new Uint8Array([...infoFrame(576, 702), ...frame(), ...frame(), ...frame()])

  it('drops the Info frame and returns its delay and padding', () => {
    const s = splitFrames(file, true)
    expect(s.info).toEqual({ delay: 576, padding: 702 })
    expect(s.frames.map((f) => f.at)).toEqual([1044, 2088, 3132])
    expect(s.rest).toBe(file.length)
  })
  it('stops before an incomplete frame, to carry it into the next chunk', () => {
    const s = splitFrames(file.subarray(0, 2500), true)
    expect(s.frames.map((f) => f.at)).toEqual([1044])
    expect(s.rest).toBe(2088)
  })
  it('later chunks: an Info-looking first frame is not dropped', () => {
    expect(splitFrames(file, false).frames).toHaveLength(4)
  })
  it('resyncs past bytes that are not a frame', () => {
    const s = splitFrames(new Uint8Array([0x00, 0xff, 0xfb, 0x01, ...frame(), ...frame()]), false)
    expect(s.frames.map((f) => f.at)).toEqual([4, 1048])
  })
  it('a file without an Info frame has no gapless info', () => {
    const s = splitFrames(new Uint8Array([...frame(), ...frame()]), true)
    expect(s.info).toBeNull()
    expect(s.frames).toHaveLength(2)
  })
})

/** Box types and sizes at the top level of `b`. */
function boxes(b: Uint8Array) {
  const out: Array<[string, number]> = []
  const v = new DataView(b.buffer, b.byteOffset)
  for (let i = 0; i < b.length; ) {
    const size = v.getUint32(i)
    out.push([String.fromCharCode(...b.subarray(i + 4, i + 8)), size])
    i += size
  }
  return out
}

describe('fMP4', () => {
  it('init segment is ftyp + moov, sized to the byte', () => {
    const init = initSegment(frameHeader(new Uint8Array(HEADER), 0)!)
    const top = boxes(init)
    expect(top.map(([t]) => t)).toEqual(['ftyp', 'moov'])
    expect(top.reduce((n, [, s]) => n + s, 0)).toBe(init.length)
  })
  it('fragment: trun data offset points at the first frame in mdat', () => {
    const b = new Uint8Array([...frame(), ...frame()])
    const out = fragment(b, splitFrames(b, false).frames, 7, 44100)
    const [[moof, moofSize], [mdat, mdatSize]] = boxes(out) as [[string, number], [string, number]]
    expect([moof, mdat]).toEqual(['moof', 'mdat'])
    expect(mdatSize).toBe(8 + 2088)
    const v = new DataView(out.buffer)
    const trun = out.findIndex((_, i) => String.fromCharCode(...out.subarray(i, i + 4)) === 'trun')
    expect(v.getUint32(trun + 8)).toBe(2) // sample count
    expect(v.getUint32(trun + 12)).toBe(moofSize + 8) // data offset, from the start of moof
    expect([...out.subarray(moofSize + 8, moofSize + 12)]).toEqual(HEADER)
  })
})
