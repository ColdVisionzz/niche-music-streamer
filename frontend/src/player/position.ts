import type { Player } from './PlayerContext'

/** Seconds into the current track, now. Not a render's value: read it in events and timers. */
export const positionOf = (p: Pick<Player, 'audio' | 'trackStart' | 'waiting'> & Partial<Pick<Player, 'broken'>>) => p.waiting ?? p.broken ?? Math.max(0, (p.audio?.currentTime ?? 0) - p.trackStart)

const MOVES = ['timeupdate', 'seeking', 'emptied', 'loadedmetadata']

/**
 * The position for a render: read when the element says it moved, and the same until then. React reads
 * it again after each render, and renders again if it differs. The desktop app's element runs on with the
 * clock, so read directly it always would, until React gives up and the page is blank.
 */
export function positionStore(p: Parameters<typeof positionOf>[0]) {
  let at = positionOf(p)
  return {
    get: () => at,
    subscribe(changed: () => void) {
      const { audio } = p
      if (!audio) return () => {}
      const moved = () => {
        at = positionOf(p)
        changed()
      }
      at = positionOf(p) // It may have moved since the render.
      MOVES.forEach((e) => audio.addEventListener(e, moved))
      return () => MOVES.forEach((e) => audio.removeEventListener(e, moved))
    },
  }
}
