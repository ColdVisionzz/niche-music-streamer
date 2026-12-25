/**
 * The cover for the system's media controls. `url` is the grid-size image, which is cached
 * already (another size would be a cold request), undefined when the track has none;
 * `known` is false until the library says which it is.
 *
 * The song's id goes on as a fragment, so no two tracks share an address. Firefox drops the
 * picture when the metadata changes and, given an address it already had, doesn't fetch it again
 * (bugzil.la/1922220, bugzil.la/2027725): the second track of an album showed no cover, or the
 * app's icon. The fragment never reaches the server, so the cached image still answers.
 */
export function mediaArtwork(url: string | undefined, known: boolean, songId: string, px: number, base = location.href): MediaImage[] {
  // Nothing rather than a stand-in while the library loads: the real one follows at once.
  if (!known) return []
  // A PNG: the media controls of macOS and Windows don't draw an SVG.
  if (!url) return [{ src: new URL('/cover.png', base).href, sizes: '512x512', type: 'image/png' }]
  return [{ src: new URL(url, base).href + '#' + encodeURIComponent(songId), sizes: `${px}x${px}` }]
}
