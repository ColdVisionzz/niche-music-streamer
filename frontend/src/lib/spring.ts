/** A value moving toward a target on a damped spring, for motion that follows the pointer. */
export interface Spring {
  x: number
  v: number
}

export const spring = (x = 0): Spring => ({ x, v: 0 })

/**
 * One step toward `to`. Stiffness `k` and damping `d` are per 60 Hz frame; `f` is the step's
 * length in those frames, so a 120 Hz screen (f = 0.5) moves at the same speed.
 */
export function step(s: Spring, to: number, k: number, d: number, f: number) {
  s.v = (s.v + (to - s.x) * k * f) * d ** f
  s.x += s.v * f
}

/** Close enough to the target and slow enough to stop animating. */
export const settled = (s: Spring, to: number) => Math.abs(to - s.x) < 0.05 && Math.abs(s.v) < 0.05

export const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), Math.max(lo, hi))
