// The audio graph behind the visualizer and the equalizer: both <audio> elements go through a gain
// (the equalizer's headroom, if it is wanted), its filters and one AnalyserNode. createMediaElementSource can't be
// undone and can stop background or lock-screen playback on phones (iOS Safari in particular), so
// on a phone this only happens once the equalizer is turned on there, and anywhere only inside a
// user gesture (a play click or key).
import { filtersOf, getEq, preamp, subscribeEq, type Filter } from '../lib/eq'

let ctx: AudioContext | null = null
let input: GainNode | null = null
let analyser: AnalyserNode | null = null
let chain: BiquadFilterNode[] = []
let elements: Array<HTMLMediaElement | null> = []
const routed = new WeakSet<HTMLMediaElement>()
/** Seconds a change takes to settle: no zipper noise while a slider moves. */
const GLIDE = 0.03

// An iPad with a trackpad matches hover + fine pointer too, so any touch support counts as a phone.
// touchscreen laptops lose the visualizer as well; acceptable for the safe default.
export const desktop = () => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches && navigator.maxTouchPoints === 0

/** Call from a user gesture. Routes the elements once and resumes a suspended context. */
export function connectAudio(from: Array<HTMLMediaElement | null> = elements) {
  elements = from
  if ((!desktop() && !getEq().on) || typeof AudioContext === 'undefined') return
  try {
    ctx ??= new AudioContext()
    if (!analyser || !input) {
      analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.75
      analyser.connect(ctx.destination)
      input = ctx.createGain()
      input.connect(analyser)
      applyEq()
    }
    for (const el of elements)
      if (el && !routed.has(el)) {
        ctx.createMediaElementSource(el).connect(input)
        routed.add(el)
      }
    // Not only 'suspended': iOS has 'interrupted' after a phone call.
    if (ctx.state !== 'running') void ctx.resume()
  } catch {
    /* no Web Audio: no visualizer or equalizer, playback is unaffected */
  }
}

/**
 * The settings into the graph. Off is every filter at 0 dB, which passes the sound through as it
 * is; the nodes are only rebuilt when a profile changes what filters there are.
 */
function applyEq() {
  if (!ctx || !input || !analyser) return
  const eq = getEq()
  // One at or past half the sample rate can't be made: it would be clamped, and act elsewhere.
  const want = filtersOf(eq).filter((f) => f.freq < ctx!.sampleRate / 2)
  const same = want.length === chain.length && want.every((f, i) => f.type === chain[i]!.type)
  if (!same) {
    input.disconnect()
    chain.forEach((n) => n.disconnect())
    chain = want.map((f) => {
      const node = ctx!.createBiquadFilter()
      node.type = f.type
      node.frequency.value = f.freq
      node.Q.value = f.q
      node.gain.value = 0
      return node
    })
    chain.reduce<AudioNode>((from, to) => from.connect(to), input).connect(analyser)
  }
  const glide = (param: AudioParam, to: number) => param.setTargetAtTime(to, ctx!.currentTime, GLIDE)
  want.forEach((f: Filter, i) => {
    const node = chain[i]!
    glide(node.frequency, f.freq)
    glide(node.Q, f.q)
    glide(node.gain, eq.on ? f.gain : 0)
  })
  glide(input.gain, 10 ** (preamp(eq, want) / 20))
}
subscribeEq(applyEq)

/** The analyser, once audio has been routed through it; null on phones or before the first play. */
export const getAnalyser = () => analyser
