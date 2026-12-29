// Command mode in the search overlay: `>` then a command, like a shell prompt.
// Other features add theirs with `commands.push(...)`.
import type { Client } from '../api/subsonic'
import type { AppContextValue } from '../AppContext'
import type { Player } from '../player/PlayerContext'
import { fuzzy } from './fuzzy'
import { cancelSleep, parseSleep, startSleep } from './sleep'
import { PALETTES, setPalette, type PaletteName } from './theme'
import { parseWhen } from './then'

export interface CommandContext {
  player: Player
  client: Client
  /** Goes to a route, e.g. '/stats', from the overlay. */
  go: (path: string) => void
  openShortcuts: () => void
  notify: AppContextValue['notify']
}

export interface Command {
  id: string
  title: string
  /** The argument hint, e.g. '<minutes|end of track>'. Commands without one take no argument. */
  args?: string
  keywords?: string[]
  /** `arg` is the text after the command. A string is a problem to show; the overlay stays open. */
  run: (ctx: CommandContext, arg: string) => string | void
}

/** "1:30", "90", "+10", "-30" to seconds; relative ones are marked. Null when it doesn't parse. */
export function parseSeek(arg: string): { s: number; by: boolean } | null {
  const m = /^([+-])?(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(arg.trim())
  if (!m) return null
  const s = (Number(m[2] ?? 0) * 60 + Number(m[3])) * (m[1] === '-' ? -1 : 1)
  return { s, by: !!m[1] }
}

let beforeMute = 0.8
/** Mute, or unmute back to the volume from before; 80 % when that is unknown, as after a reload. */
export function toggleMute(p: Pick<Player, 'volume' | 'setVolume'>) {
  if (p.volume) beforeMute = p.volume
  p.setVolume(p.volume ? 0 : beforeMute)
}

const go = (section: string): Command => ({ id: `go-${section}`, title: `go ${section}`, run: (c) => c.go('/' + section) })
const repeat = (to: Player['repeat']): Command => ({
  id: `repeat-${to}`,
  title: `repeat ${to}`,
  // cycleRepeat is the player's only way in: off → all → one → off.
  run: ({ player: p }) => {
    const order = ['off', 'all', 'one']
    for (let n = (order.indexOf(to) - order.indexOf(p.repeat) + 3) % 3; n > 0; n--) p.cycleRepeat()
  },
})

export const commands: Command[] = [
  { id: 'toggle', title: 'play / pause', keywords: ['resume', 'stop'], run: (c) => c.player.toggle() },
  { id: 'next', title: 'next', keywords: ['skip'], run: (c) => c.player.next() },
  { id: 'previous', title: 'previous', keywords: ['back'], run: (c) => c.player.previous() },
  { id: 'shuffle-on', title: 'shuffle on', run: ({ player: p }) => void (p.shuffle || p.toggleShuffle()) },
  { id: 'shuffle-off', title: 'shuffle off', run: ({ player: p }) => void (p.shuffle && p.toggleShuffle()) },
  repeat('off'),
  repeat('all'),
  repeat('one'),
  {
    id: 'clear-queue',
    title: 'clear queue',
    keywords: ['empty'],
    // What's up next goes; the playing track plays on and the played ones stay, like any player's "clear".
    // Undo puts them back after the current track, in order.
    run: ({ player: p, notify }) => {
      const tail = p.queue.slice(p.index + 1)
      p.clearAfter()
      if (tail.length) notify(`cleared ${tail.length} ${tail.length === 1 ? 'track' : 'tracks'}`, 'info', { action: { label: 'undo', run: () => p.playNext(tail) } })
    },
  },
  {
    id: 'sleep',
    title: 'sleep',
    args: '<minutes|end of track|end of album|cancel>',
    keywords: ['timer'],
    run: ({ player: p }, arg) => {
      const s = parseSleep(arg, p.current)
      if (!s) return p.current ? 'sleep takes minutes, end of track, end of album or cancel' : 'nothing is playing'
      if (s === 'cancel') cancelSleep()
      else startSleep(s)
    },
  },
  {
    id: 'volume',
    title: 'volume',
    args: '<0–100>',
    run: ({ player: p }, arg) => {
      const m = /^(\d+)%?$/.exec(arg.trim())
      if (!m) return 'volume takes a number from 0 to 100'
      p.setVolume(Math.min(100, +m[1]!) / 100)
    },
  },
  {
    id: 'theme',
    title: 'theme',
    args: '<phosphor|amber|ice|paper|mono|pin|follow>',
    keywords: ['palette', 'colours', 'colors'],
    run: (_, arg) => {
      const a = arg.trim().toLowerCase()
      if (Object.hasOwn(PALETTES, a)) return setPalette({ palette: a as PaletteName })
      // `pin` keeps the palette while a track plays; `follow` lets the playing cover replace it again.
      if (/^(pin|follow( cover)? off)$/.test(a)) return setPalette({ followCover: false })
      if (/^(follow( cover)?( on)?|unpin)$/.test(a)) return setPalette({ followCover: true })
      return `theme takes ${Object.keys(PALETTES).join(', ')}, pin or follow`
    },
  },
  { id: 'mute', title: 'mute', keywords: ['unmute'], run: ({ player: p }) => toggleMute(p) },
  {
    id: 'seek',
    title: 'seek',
    args: '<1:30|+10|-10>',
    run: ({ player: p }, arg) => {
      const t = parseSeek(arg)
      if (!t) return 'seek takes a time like 1:30, or +10 / -10 seconds'
      if (t.by) p.seekBy(t.s)
      else p.seek(t.s)
    },
  },
  go('home'),
  go('albums'),
  go('artists'),
  go('songs'),
  go('stats'),
  go('wishlist'),
  go('now'),
  { id: 'settings', title: 'settings', keywords: ['preferences', 'options', 'theme', 'account', 'sign out'], run: (c) => c.go('/settings') },
  { id: 'guess', title: 'guess', keywords: ['quiz', 'game', 'name that tune', 'play', 'song'], run: (c) => c.go('/guess') },
  { id: 'tidy', title: 'library check', keywords: ['tidy', 'tags', 'missing', 'duplicates', 'health', 'admin'], run: (c) => c.go('/tidy') },
  { id: 'map', title: 'map', keywords: ['atlas', 'explore', 'discover', 'artists', 'styles'], run: (c) => c.go('/map') },
  {
    id: 'back-to',
    title: 'back to',
    args: '<july 2019|summer 2016|a year ago>',
    keywords: ['back then', 'time machine', 'memories', 'history', 'year', 'month'],
    run: (c, arg) => {
      if (!arg.trim()) return c.go('/then')
      const w = parseWhen(arg, new Date())
      if (!w) return `no time called “${arg.trim()}”: try july 2019, summer 2016 or a year ago`
      c.go('/then/' + w.key)
    },
  },
  { id: 'bring', title: 'bring your history', keywords: ['import', 'spotify', 'last.fm', 'listenbrainz', 'scrobbles'], run: (c) => c.go('/bring') },
  { id: 'shortcuts', title: 'shortcuts', keywords: ['keys', 'help', '?'], run: (c) => c.openShortcuts() },
]

export interface CommandMatch {
  command: Command
  arg: string
  /** Matched characters of the title, for highlighting; empty when a keyword matched. */
  indices: number[]
}

/**
 * Commands matching `query` (the text after `>`), best first; all of them for an empty query.
 * A command with an argument hint matches on the words before the argument: "sle 30" is sleep
 * with "30". One without matches on the whole query.
 */
export function matchCommands(query: string, list = commands): CommandMatch[] {
  const q = query.trim().replace(/\s+/g, ' ')
  if (!q) return list.map((command) => ({ command, arg: '', indices: [] }))
  const words = q.split(' ')
  const found: (CommandMatch & { score: number })[] = []
  for (const command of list) {
    let best: (CommandMatch & { score: number }) | null = null
    for (let n = words.length; n >= (command.args ? 1 : words.length); n--) {
      const head = words.slice(0, n).join(' ')
      for (const text of [command.title, ...(command.keywords ?? [])]) {
        const m = fuzzy(head, text)
        // A keyword counts a little less than the title.
        const score = m && m.score - (text === command.title ? 0 : 1)
        if (m && score! > (best?.score ?? -Infinity))
          best = { command, arg: words.slice(n).join(' '), indices: text === command.title ? m.indices : [], score: score! }
      }
    }
    if (best) found.push(best)
  }
  return found.sort((a, b) => b.score - a.score).map(({ score: _, ...m }) => m)
}
