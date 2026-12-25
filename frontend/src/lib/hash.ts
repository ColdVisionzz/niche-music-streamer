/** The path in a hash like `#/album/a%20b?x=1`, decoded: ['album', 'a b']. A part that isn't valid encoding (a link cut short at "%") stays as it is. */
export const pathOf = (hash: string): string[] =>
  (hash.replace(/^#\/?/, '').split('?')[0] ?? '')
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part)
      } catch {
        return part
      }
    })
