import type { Player } from './PlayerContext'

/** Seconds into the current track, now. Not a render's value: read it in events and timers. */
export const positionOf = (p: Pick<Player, 'audio' | 'trackStart' | 'waiting'>) => p.waiting ?? Math.max(0, (p.audio?.currentTime ?? 0) - p.trackStart)
