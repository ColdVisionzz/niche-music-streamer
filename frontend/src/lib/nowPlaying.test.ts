import { describe, expect, it } from 'vitest'
import type { NowPlayingEntry } from '../api/subsonic'
import { othersPlaying } from './nowPlaying'

const e = (username: string, minutesAgo: number, id = username + minutesAgo) =>
  ({ id, title: id, album: 'a', albumId: 'al', artist: 'x', duration: 1, username, minutesAgo }) as NowPlayingEntry

describe('othersPlaying', () => {
  it('leaves out me (any case), keeps each user’s most recent player, most recent first', () => {
    const got = othersPlaying([e('Owner', 0), e('alice', 4), e('kit', 2), e('alice', 1)], 'owner')
    expect(got.map((x) => x.id)).toEqual(['alice1', 'kit2'])
  })

  it('is empty when only I am playing', () => {
    expect(othersPlaying([e('owner', 0)], 'owner')).toEqual([])
  })
})
