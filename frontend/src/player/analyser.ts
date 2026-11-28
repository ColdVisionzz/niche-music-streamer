// Real-audio analysis for the visualizer. Both <audio> elements are routed
// through one AnalyserNode. createMediaElementSource can't be undone and can stop background
// or lock-screen playback on phones (iOS Safari in particular), so this only happens on
// desktop-class devices, and only inside a user gesture (a play click or key).

let ctx: AudioContext | null = null
let analyser: AnalyserNode | null = null
const routed = new WeakSet<HTMLMediaElement>()

// An iPad with a trackpad matches hover + fine pointer too, so any touch support counts as a phone.
// touchscreen laptops lose the visualizer as well; acceptable for the safe default.
const desktop = () => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches && navigator.maxTouchPoints === 0

/** Call from a user gesture. Routes the elements once and resumes a suspended context. */
export function connectAudio(elements: Array<HTMLMediaElement | null>) {
  if (!desktop() || typeof AudioContext === 'undefined') return
  try {
    ctx ??= new AudioContext()
    if (!analyser) {
      analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.75
      analyser.connect(ctx.destination)
    }
    for (const el of elements)
      if (el && !routed.has(el)) {
        ctx.createMediaElementSource(el).connect(analyser)
        routed.add(el)
      }
    if (ctx.state === 'suspended') void ctx.resume()
  } catch {
    /* no Web Audio: no visualizer, playback is unaffected */
  }
}

/** The analyser, once audio has been routed through it; null on phones or before the first play. */
export const getAnalyser = () => analyser
