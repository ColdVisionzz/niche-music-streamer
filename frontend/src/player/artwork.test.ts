import { describe, expect, it } from 'vitest'
import { mediaArtwork } from './artwork'

const at = (url: string | undefined, known: boolean, id: string) => mediaArtwork(url, known, id, 440, 'https://music.example/#/now')

describe('mediaArtwork', () => {
  it('gives two tracks of one album their own address for the same image', () => {
    const [a] = at('/rest/getCoverArt?id=al-1', true, 's1')
    const [b] = at('/rest/getCoverArt?id=al-1', true, 's 2')
    expect(a).toEqual({ src: 'https://music.example/rest/getCoverArt?id=al-1#s1', sizes: '440x440' })
    expect(b!.src).toBe('https://music.example/rest/getCoverArt?id=al-1#s%202')
    expect(new URL(a!.src).search).toBe(new URL(b!.src).search)
  })

  it('has a PNG for a track without a cover, and nothing until that is known', () => {
    expect(at(undefined, true, 's1')).toEqual([{ src: 'https://music.example/cover.png', sizes: '512x512', type: 'image/png' }])
    expect(at(undefined, false, 's1')).toEqual([])
  })
})
