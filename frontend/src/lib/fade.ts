// The clock of a theme change, and what makes a frame of it cheap. One requestAnimationFrame loop moves
// the tokens on the body, and everything else (the canvases, the system's bars, the mini player) follows
// those in the same frame. Not a CSS transition: the reset for `prefers-reduced-motion` turns those off, so
// with a phone's animations off the whole app changed colour at once (a fade isn't motion); in Safari the
// elements' own transitions held it up until it jumped; and older engines can't animate a token at all.

export const FADE_MS = 500
/** A frame that took longer moves the fade by this much only: after a hitch it goes on, and doesn't jump. */
const LONGEST_STEP = 50

/** How far along (0 to 1) a fade is, a frame of `ms` later. */
export const advance = (at: number, ms: number) => Math.min(1, at + Math.min(Math.max(0, ms), LONGEST_STEP) / FADE_MS)
/** Slow out, slow in. In CSS: cubic-bezier(1/3, 0, 2/3, 1). */
export const ease = (at: number) => at * at * (3 - 2 * at)

let stop: (() => void) | undefined

/**
 * Calls `step` once a frame with how far along the change is, 1 at the end. A new fade takes over from the
 * one that runs. Nobody sees a hidden page fade, and it gets no frames: then it is at its end at once.
 */
export function fade(step: (eased: number) => void) {
  stop?.()
  // The mini player's window is seen, and has frames, while its page is hidden.
  const mini = (window as { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window
  const clock = document.hidden ? mini : window
  if (!clock) {
    end()
    return step(1)
  }
  const root = document.documentElement
  root.dataset.fading = ''
  let at = 0
  let last: number | undefined
  let frame = 0
  const tick = (now: number) => {
    // The first frame is a nominal one: it also restyles everything out of sight (skipUnseen).
    at = advance(at, last === undefined ? 16 : now - last)
    last = now
    // The end is a frame after the last step, which would otherwise start the elements' own transitions.
    frame = clock.requestAnimationFrame(at < 1 ? tick : end)
    step(ease(at))
  }
  const cut = () => {
    if (document.hidden !== (clock !== window)) {
      end()
      step(1)
    }
  }
  function end() {
    stop?.()
    stop = undefined
    delete document.documentElement.dataset.fading
    for (const el of document.querySelectorAll('[data-ahead]')) el.removeAttribute('data-ahead')
  }
  document.addEventListener('visibilitychange', cut)
  stop = () => {
    clock.cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', cut)
  }
  frame = clock.requestAnimationFrame(tick)
}

/**
 * Marks what is scrolled out of view, so it takes the new colours at once (`data-ahead` in global.css) and
 * the frames after restyle only what is on screen: on a phone's home page a tenth of the elements.
 * Colours only, so nothing moves. `inks` are the text tokens and their colours now, as rgb().
 */
export function skipUnseen(inks: Map<string, string>) {
  const marks: Array<[Element, string]> = []
  const [w, h] = [innerWidth, innerHeight]
  const look = (parent: Element) => {
    let ink: string | undefined | null = null
    for (const el of parent.children) {
      if (!el.childElementCount) continue
      const r = el.getBoundingClientRect()
      if (!r.width && !r.height && el.checkVisibility?.() === false) continue
      const unseen = (r.width || r.height) && (r.bottom < 0 || r.top > h || r.right < 0 || r.left > w)
      // In view, or it holds something that is wherever it stands itself.
      if (!unseen || el.querySelector(':modal, [data-fixed]')) {
        look(el)
        continue
      }
      // Its text is inherited from above, which goes on changing: it needs that colour's name.
      if (ink === null) ink = inks.get(getComputedStyle(parent).color)
      if (ink) marks.push([el, ink])
    }
  }
  look(document.body)
  // After all the reading, so the page is laid out once.
  for (const [el, ink] of marks) el.setAttribute('data-ahead', ink)
}
