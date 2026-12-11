import { describe, expect, it } from 'vitest'
import type { Player } from '../player/PlayerContext'
import { commands, matchCommands, parseSeek, toggleMute, type CommandContext } from './commands'
import { cancelSleep, getSleep } from './sleep'

const top = (q: string) => {
  const m = matchCommands(q)[0]
  return m && [m.command.id, m.arg]
}

describe('matchCommands', () => {
  it('lists every command for an empty query', () => {
    expect(matchCommands('  ')).toHaveLength(commands.length)
  })

  it('splits a command from its argument', () => {
    expect(top('sle 30')).toEqual(['sleep', '30'])
    expect(top('sleep end of track')).toEqual(['sleep', 'end of track'])
    expect(top('vol 40')).toEqual(['volume', '40'])
    expect(top('seek 1:30')).toEqual(['seek', '1:30'])
  })

  it('matches whole titles for commands without arguments', () => {
    expect(top('shuffle on')).toEqual(['shuffle-on', ''])
    expect(top('shuf off')).toEqual(['shuffle-off', ''])
    expect(top('rep one')).toEqual(['repeat-one', ''])
    expect(top('go st')).toEqual(['go-stats', ''])
    expect(top('clear')).toEqual(['clear-queue', ''])
    // An argument-less command doesn't take trailing words.
    expect(matchCommands('next 5').some((m) => m.command.id === 'next')).toBe(false)
  })

  it('matches keywords, and highlights only title matches', () => {
    expect(top('skip')).toEqual(['next', ''])
    expect(top('?')).toEqual(['shortcuts', ''])
    expect(matchCommands('skip')[0]!.indices).toEqual([])
    expect(matchCommands('sle')[0]!.indices).toEqual([0, 1, 2])
  })
})

describe('parseSeek', () => {
  it('reads times and relative seconds', () => {
    expect(parseSeek('1:30')).toEqual({ s: 90, by: false })
    expect(parseSeek('45')).toEqual({ s: 45, by: false })
    expect(parseSeek('+10')).toEqual({ s: 10, by: true })
    expect(parseSeek('-1:00')).toEqual({ s: -60, by: true })
    expect(parseSeek('soon')).toBeNull()
  })
})

describe('run', () => {
  const calls: string[] = []
  const player = {
    current: { id: 's1', albumId: 'a1' },
    queue: [{ id: 's0' }, { id: 's1' }, { id: 's2' }, { id: 's3' }],
    index: 1,
    repeat: 'all',
    shuffle: false,
    volume: 0.5,
    cycleRepeat: () => calls.push('cycle'),
    clearAfter: () => calls.push('clear after'),
    setVolume: (v: number) => calls.push(`volume ${v}`),
    toggleShuffle: () => calls.push('shuffle'),
    playNext: (songs: { id: string }[]) => calls.push(`play next ${songs.map((x) => x.id)}`),
  } as unknown as Player
  let undo = () => {}
  const ctx: CommandContext = {
    player,
    client: {} as CommandContext['client'],
    go: (p) => void calls.push(`go ${p}`),
    openShortcuts: () => void calls.push('sheet'),
    notify: (message, _, opts) => {
      calls.push(`${message} [ ${opts?.action?.label} ]`)
      undo = opts?.action?.run ?? (() => {})
    },
  }
  const run = (q: string) => {
    calls.length = 0
    const m = matchCommands(q)[0]!
    return [m.command.run(ctx, m.arg), ...calls]
  }

  it('drives the player', () => {
    expect(run('repeat one')).toEqual([undefined, 'cycle'])
    expect(run('repeat off')).toEqual([undefined, 'cycle', 'cycle'])
    expect(run('repeat all')).toEqual([undefined])
    expect(run('clear queue')).toEqual([undefined, 'clear after', 'cleared 2 tracks [ undo ]'])
    calls.length = 0
    undo()
    expect(calls).toEqual(['play next s2,s3'])
    expect(run('volume 40')).toEqual([undefined, 'volume 0.4'])
    expect(run('volume loud')[0]).toMatch(/0 to 100/)
    expect(run('shuffle off')).toEqual([undefined])
    expect(run('go stats')).toEqual([undefined, 'go /stats'])
  })

  it('starts, explains and cancels the sleep timer', () => {
    run('sleep 30')
    const s = getSleep()
    expect(s && 'at' in s && Math.round((s.at - Date.now()) / 60_000)).toBe(30)
    run('sleep end of album')
    expect(getSleep()).toEqual({ end: 'album', id: 'a1' })
    expect(run('sleep later')[0]).toMatch(/minutes/)
    run('sleep cancel')
    expect(getSleep()).toBeNull()
    cancelSleep()
  })
})

describe('toggleMute', () => {
  it('unmutes back to the volume from before muting', () => {
    const p = { volume: 0.35, setVolume: (v: number) => void (p.volume = v) }
    toggleMute(p)
    expect(p.volume).toBe(0)
    toggleMute(p)
    expect(p.volume).toBe(0.35)
  })
})
