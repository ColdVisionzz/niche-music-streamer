import { describe, expect, it } from 'vitest'
import { albumFinder, artistFinder, matchAlbums, normalise, trackKeys } from './normalise'

describe('normalise', () => {
  it.each([
    // [artist, album] pairs that must produce the same key
    [['Björk', 'Homogenic'], ['bjork', 'HOMOGENIC']],
    [['Charli XCX', 'CRASH (Deluxe)'], ['Charli XCX', 'Crash']],
    [['Hi-C', 'PRETTY D3M0N R0KKSTARZZ (Deluxe Edition)'], ['Hi-C', 'Pretty D3m0n R0kkstarzz']],
    [['Masayoshi Takanaka', 'An Insatiable High (1995 Remaster)'], ['Masayoshi Takanaka', 'An Insatiable High']],
    [['Porter Robinson', 'Worlds (limited edition)'], ['Porter Robinson', 'Worlds']],
    [['Bob Dylan', 'Blonde on Blonde - 2019 Remastered'], ['Bob Dylan', 'Blonde On Blonde']],
    [['Bob Dylan', 'Desire [Remastered] (Expanded)'], ['Bob Dylan', 'Desire']],
    [['X', 'Album (1998)'], ['X', 'Album']],
    [['The Beach Boys', 'Pet Sounds'], ['Beach Boys', 'Pet Sounds']],
    [['Billy Woods & Kenny Segal', 'Maps'], ['billy woods and Kenny Segal', 'Maps']],
    [['MF DOOM', 'MM..FOOD'], ['MF Doom', 'MM.. Food']],
    [['Mort Garson', 'Mother Earth’s Plantasia'], ['Mort Garson', "Mother Earth's Plantasia"]],
    [['bleood', '​i swear i dont have a ego'], ['bleood', 'i swear i dont have a ego']],
    [['jody积融', 'Is it gonna happen again？'], ['jody积融', 'Is it gonna happen again?']],
    [['Carly Rae Jepsen', 'E•MO•TION'], ['Carly Rae Jepsen', 'Emotion']],
    [['Crystal Castles', '(II) '], ['Crystal Castles', '(II)']],
    [['100 gecs', '10,000 gecs'], ['100 gecs', '10000 gecs']],
    [['AKRIILA', 'lucy miró al mundo'], ['Akriila', 'lucy miro al mundo']],
  ])('%j matches %j', (a, b) => {
    expect(normalise(a[0]!, a[1]!)).toBe(normalise(b[0]!, b[1]!))
  })

  it.each([
    [['100 gecs', '1000 gecs'], ['100 gecs', '10,000 gecs']],
    [['Playboi Carti', 'MUSIC - SORRY 4 DA WAIT'], ['Playboi Carti', 'MUSIC']], // a dash suffix that is not an edition
    [['Charli XCX', 'BRAT (signed)'], ['Charli XCX', 'BRAT']], // only the listed qualifiers are stripped
    [['Jane Remover', '♡'], ['Justice', '✝']],
    [['Jane Remover', '♡'], ['Jane Remover', '♥']], // symbol-only names keep their symbols
    [['Atari Teenage Riot', '1995'], ['Atari Teenage Riot', '1999']], // a year that is the whole title stays
  ])('%j does not match %j', (a, b) => {
    expect(normalise(a[0]!, a[1]!)).not.toBe(normalise(b[0]!, b[1]!))
  })
})

describe('matchAlbums', () => {
  const L = (artist: string, name: string, mbid?: string) => ({ id: `${artist}/${name}`, artist, name, mbid })

  it('matches by MusicBrainz id first, even when the names differ', () => {
    const local = [L('Aphex Twin', 'SAW 85-92', 'mb1')]
    const remote = [L('Aphex Twin', 'Selected Ambient Works 85-92', 'mb1')]
    expect(matchAlbums(local, remote).pairs).toHaveLength(1)
  })

  it('matches by normalised key and reports what is left on both sides', () => {
    const local = [L('Björk', 'Vespertine'), L('Bjork', 'Debut')]
    const remote = [L('Bjork', 'Vespertine (Deluxe)'), L('Björk', 'Post')]
    const r = matchAlbums(local, remote)
    expect(r.pairs.map(([l, rr]) => [l.name, rr.name])).toEqual([['Vespertine', 'Vespertine (Deluxe)']])
    expect(r.unmatchedLocal.map((l) => l.name)).toEqual(['Debut'])
    expect(r.unmatchedRemote.map((x) => x.name)).toEqual(['Post'])
  })

  it('pairs every edition that normalises to the same key', () => {
    const local = [L('Charli XCX', 'CRASH')]
    const remote = [L('Charli XCX', 'Crash'), L('Charli XCX', 'CRASH (Deluxe)')]
    expect(matchAlbums(local, remote).pairs).toHaveLength(2)
  })

  it('falls back to album + first artist word, only when unique', () => {
    const local = [L('Czarface & MF Doom', 'Super What'), L('Bladee & Ecco2k', 'Crest')]
    const remote = [L('Czarface', 'Super What?'), L('Bladee', 'Crest'), L('Bladee', 'Crest (Remix)')]
    const r = matchAlbums(local, remote)
    expect(r.pairs.map(([l]) => l.name).sort()).toEqual(['Crest', 'Super What'])

    // Two local albums share the loose key: neither is matched by it.
    const amb = matchAlbums([L('Bladee & Ecco2k', 'Crest'), L('Bladee & Mechatok', 'Crest')], [L('Bladee', 'Crest')])
    expect(amb.pairs).toHaveLength(0)
    expect(amb.unmatchedRemote).toHaveLength(1)
  })
})

describe('trackKeys', () => {
  const k = (artist: string, title: string) => trackKeys(artist, title)
  it.each([
    // [artist, title] pairs from the library and Last.fm that must share the exact key
    [['100 gecs', 'ringtone (Remix) (feat. Charli XCX, Rico Nasty & Kero Kero Bonito)'], ['100 gecs', 'ringtone (Remix)']],
    [['Bladee', 'I DONT LIKE PEOPLE  (feat. Yung Lean)'], ['Bladee', 'I DONT LIKE PEOPLE']],
    [['Kero One', 'Give Thanks [feat. Niamaj]'], ['Kero One', 'Give Thanks (feat. Niamaj)']],
    [['Bladee', 'ebay ft. thaiboy digital & ecco2k'], ['Bladee', 'ebay (feat. thaiboy digital & ecco2k)']],
    [['Bladee feat. Yung Lean', 'FUN FACT'], ['Bladee', 'FUN FACT']],
    [['POLO PERKS <3 <3 <3, AyooLii & FearDorian', 'RAINBOW'], ['POLO PERKS <3 <3 <3, AyooLii & FearDorian', 'Rainbow']],
  ])('%j matches %j exactly', (a, b) => {
    expect(k(a[0]!, a[1]!).exact).toBe(k(b[0]!, b[1]!).exact)
  })

  it.each([
    [['Jamiroquai', 'Runaway (Remastered 2006)'], ['Jamiroquai', 'Runaway']],
    [['Jamiroquai', 'Scam (Live)'], ['Jamiroquai', 'Scam']],
    [['Cameron Winter', 'Try as I May (Live at Carnegie Hall)'], ['Cameron Winter', 'Try as I May']],
    [['Bob Dylan', 'Desire - 2019 Remastered'], ['Bob Dylan', 'Desire']],
    [['Kenichiro Nishihara', 'my leaving (2023 Wax Alchemy Remastered) (feat. Mabanua)'], ['Kenichiro Nishihara', 'my leaving']],
  ])('%j keeps its version in the exact key but shares the base key with %j', (a, b) => {
    expect(k(a[0]!, a[1]!).exact).not.toBe(k(b[0]!, b[1]!).exact)
    expect(k(a[0]!, a[1]!).base).toBe(k(b[0]!, b[1]!).base)
  })

  it.each([
    [['2Slimey', 'Live in bass'], ['2Slimey', 'in bass']], // "Live" that is part of the title stays
    [['Ada Rook', 'i am not alive'], ['Ada Rook', 'i am not']],
    [['Jamiroquai', 'Light Years (4 to da Floor mix)'], ['Jamiroquai', 'Light Years']], // a mix is a different track
    [['Daft Punk', 'Aerodynamic'], ['Da', 'Aerodynamic']],
  ])('%j does not match %j', (a, b) => {
    expect(k(a[0]!, a[1]!).base).not.toBe(k(b[0]!, b[1]!).base)
  })
})

describe('albumFinder', () => {
  const find = albumFinder([
    { id: 'crest', artist: 'Bladee & Ecco2k', name: 'Crest' },
    { id: 'fever', artist: 'BUCKSHOT', name: 'FEVER', artists: [{ name: 'BUCKSHOT' }, { name: 'FAKEMINK' }] },
    { id: 'crash', artist: 'Charli XCX', name: 'CRASH' },
  ])
  it('finds an album by normalised names and credited artists', () => {
    expect(find('Bladee & Ecco2k', 'Crest')?.id).toBe('crest')
    expect(find('Bladee', 'Crest')?.id).toBe('crest')
    expect(find('BUCKSHOT & FAKEMINK', 'FEVER')?.id).toBe('fever')
    expect(find('Charli XCX', 'CRASH (Deluxe)')?.id).toBe('crash')
    expect(find('Charli XCX', 'BRAT')).toBeUndefined()
    expect(find('Charli XCX', '')).toBeUndefined()
  })
})

describe('artistFinder', () => {
  const find = artistFinder([
    { artist: 'Bladee & Ecco2k', artistId: 'be', coverArt: 'crest', artists: [{ id: 'b', name: 'Bladee' }, { id: 'e', name: 'Ecco2k' }] },
    { artist: 'Bladee', artistId: 'b', coverArt: 'gluee' },
    { artist: 'Björk', artistId: 'bj', coverArt: 'debut' },
  ])
  it('finds the artist and the cover of its first album', () => {
    expect(find('Bladee')).toEqual({ id: 'b', coverArt: 'crest' })
    expect(find('bjork')?.id).toBe('bj')
    expect(find('Ecco2k & Someone')?.id).toBe('e')
    expect(find('Nobody')).toBeUndefined()
  })
})
