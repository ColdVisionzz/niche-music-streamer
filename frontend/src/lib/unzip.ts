// Reads files out of a .zip in the browser: the central directory at its end says where each one
// is, and DecompressionStream inflates it. No zip64 and no encryption: exports of a few MB have neither.

/** The text of each file whose name `want` takes, in the archive's order. */
export async function unzipText(zip: Blob, want: (name: string) => boolean): Promise<Array<{ name: string; text: string }>> {
  const bad = () => new Error('this zip can’t be read; unpack it and choose the files inside')
  // The end record: 22 bytes, then a comment of at most 64 KB.
  const from = Math.max(0, zip.size - 22 - 0xffff)
  const tail = new DataView(await zip.slice(from).arrayBuffer())
  let end = tail.byteLength - 22
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw bad()
  const count = tail.getUint16(end + 10, true)
  const size = tail.getUint32(end + 12, true)
  const start = tail.getUint32(end + 16, true)
  if (start === 0xffffffff || start + size > zip.size) throw bad()
  const dir = new DataView(await zip.slice(start, start + size).arrayBuffer())
  const out: Array<{ name: string; text: string }> = []
  for (let i = 0, at = 0; i < count; i++) {
    if (at + 46 > dir.byteLength || dir.getUint32(at, true) !== 0x02014b50) throw bad()
    const method = dir.getUint16(at + 10, true)
    const packed = dir.getUint32(at + 20, true)
    const nameLength = dir.getUint16(at + 28, true)
    const offset = dir.getUint32(at + 42, true)
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, at + 46, nameLength))
    at += 46 + nameLength + dir.getUint16(at + 30, true) + dir.getUint16(at + 32, true)
    if (!want(name)) continue
    if (method !== 0 && method !== 8) throw bad()
    // The file's own header repeats its name, with extra fields of another length.
    const head = new DataView(await zip.slice(offset, offset + 30).arrayBuffer())
    const data = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true)
    const body = zip.slice(data, data + packed)
    out.push({ name, text: await (method ? new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : body.text()) })
  }
  return out
}
