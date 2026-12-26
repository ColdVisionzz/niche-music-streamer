// The queue follows you from device to device (lib/handoff.ts, server/handoff.ts): this one says
// what it plays, looks for something newer from another when it opens or comes back into view, and
// stops when what it plays is picked up elsewhere. Mounted once in App.tsx.
import { useEffect, useRef } from 'react'
import { useApp } from '../AppContext'
import { usePlayer, type Player } from '../player/PlayerContext'
import { parseSaved, QUEUE_KEY } from '../player/persist'
import { positionOf } from '../player/position'
import { commands } from '../lib/commands'
import { deviceId, deviceName, EVERY, getOffer, offerFrom, offerNow, setOffer } from '../lib/handoff'
import { formatTime } from '../lib/format'
import { loadSongs } from '../lib/songs'
import { stopRadio } from './Radio'
import { useTogether } from './Together'

const SONGS_MAX = 500
/** Between looks: a tab flicked to and fro asks once. */
const LOOK = 5000
const IDLE = 60_000
/** A device that plays again after this long is news again. */
const AGAIN = 10 * 60_000
/** Home opens with what is there. */
let lookNow: (() => void) | undefined
export const lookForHandoff = () => lookNow?.()

let taking = false
/** When each other device was last seen playing (0: only what it left), by its id. */
const told = new Map<string, number>()
/** Goes on here with what another device plays or played. Call from a click or key. */
export function pickUp(p: Player) {
  const o = getOffer()
  if (!o) return
  taking = true
  setOffer(null)
  stopRadio()
  // In the order it had there.
  if (p.shuffle) p.toggleShuffle()
  const { index, position } = offerNow(o)
  p.playSongs(o.songs, index, position, true)
}

commands.push({
  id: 'pick-up',
  title: 'pick up',
  keywords: ['continue', 'device', 'handoff', 'transfer', 'phone'],
  run: ({ player }) => {
    const o = getOffer()
    if (!o) return 'nothing newer on another device'
    pickUp(player)
  },
})

export function HandoffKeeper() {
  const { client, niche, notify } = useApp()
  const p = usePlayer()
  const latest = useRef(p)
  latest.current = p
  const user = client.credentials.username
  // A guest's queue is the host's.
  const guest = useTogether()?.role === 'guest'
  const { current, playing, waiting } = p

  // Look: at the start, on home, once a minute, and when the app comes back into view, while nothing plays here.
  useEffect(() => {
    gone.current = false
    let live = true
    let looked = 0
    const look = async () => {
      if (document.visibilityState !== 'visible' || latest.current.playing || Date.now() - looked < LOOK) return
      looked = Date.now()
      try {
        const { last } = await niche.handoff()
        if (!live || !last || last.device === deviceId()) return void (live && setOffer(null))
        const songs = await loadSongs(client)
        if (!live || latest.current.playing || !songs) return
        const mine = parseSaved(localStorage.getItem(QUEUE_KEY + user), user, Date.now())
        const playedAt = mine?.played ?? mine?.at ?? 0
        const offer = offerFrom(last, { device: deviceId(), name: deviceName(navigator.userAgent, navigator.maxTouchPoints), playedAt }, new Map(songs.map((s) => [s.id, s])), Date.now())
        setOffer(offer)
        if (!offer) return
        // Said once, not for each song it goes on to; home's tile keeps up.
        const known = told.get(offer.device)
        if (offer.live) told.set(offer.device, Date.now())
        else if (known === undefined) told.set(offer.device, 0)
        if (offer.live ? Date.now() - (known ?? 0) < AGAIN : known !== undefined) return
        const { title } = offer.songs[offer.index]!
        notify(offer.live ? `“${title}” is playing on ${offer.where}` : `you left “${title}” at ${formatTime(offer.position)} on ${offer.where}`, 'info', {
          action: { label: offer.live ? 'play here' : 'pick up', run: () => pickUp(latest.current) },
        })
      } catch {
        /* no connection, or a server without it: nothing to offer */
      }
    }
    const again = () => void look()
    again()
    lookNow = again
    const timer = setInterval(again, IDLE)
    document.addEventListener('visibilitychange', again)
    return () => {
      live = false
      gone.current = true
      lookNow = undefined
      clearInterval(timer)
      document.removeEventListener('visibilitychange', again)
      setOffer(null)
      told.clear()
      taking = false
    }
  }, [client, niche, notify, user])

  // Say: on each song, on play and pause, and every so often between.
  const played = useRef(false)
  /** Stopped because it was picked up elsewhere: that device has the last word until this one plays again. */
  const quiet = useRef(false)
  if (playing) played.current = true
  /** The last thing said was that it plays: not saying so before means someone pressed play since. */
  const said = useRef(false)
  const gone = useRef(false)
  const id = current?.id
  useEffect(() => {
    // What the last visit left waiting has been said by the last visit.
    if (!id || !played.current || waiting !== null || guest) return
    if (quiet.current && !playing) return
    quiet.current = false
    if (playing) setOffer(null)
    const say = () => {
      const q = latest.current
      if (!q.current) return
      const start = Math.max(0, Math.min(q.index - SONGS_MAX / 5, q.queue.length - SONGS_MAX))
      const take = taking
      taking = false
      const before = said.current
      said.current = q.playing
      const started = q.playing && !before
      niche
        .reportHandoff({
          device: deviceId(),
          name: deviceName(navigator.userAgent, navigator.maxTouchPoints),
          songs: q.queue.slice(start, start + SONGS_MAX).map((s) => s.id),
          index: q.index - start,
          position: positionOf(q),
          playing: q.playing,
          ...(take && { take }),
          ...(started && { started }),
        })
        .then(
          ({ moved, to }) => {
            if (!moved || gone.current || !latest.current.playing) return
            quiet.current = true
            // The one it moved to isn't news here.
            if (to) told.set(to, Date.now())
            latest.current.toggle()
            notify(`moved to ${moved === deviceName(navigator.userAgent, navigator.maxTouchPoints) ? `another ${moved}` : `your ${moved}`}`, 'info', {
              action: {
                label: 'play here',
                run: () => {
                  if (latest.current.playing) return
                  taking = true
                  latest.current.toggle()
                },
              },
            })
          },
          () => {
            // Said with the next one.
            if (take) taking = true
            // A pause that wasn't heard is still a pause: the next play is someone's.
            if (q.playing) said.current = before
          },
        )
    }
    // Once the song's start has settled; a run of skips says one thing.
    const soon = setTimeout(say, 800)
    const timer = playing ? setInterval(say, EVERY * 1000) : undefined
    return () => {
      clearTimeout(soon)
      clearInterval(timer)
    }
  }, [id, playing, waiting, guest, niche, notify])
  return null
}
