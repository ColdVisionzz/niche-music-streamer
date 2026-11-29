// Tiny stand-ins for album covers, shown blurred while the real cover loads. Navidrome
// downsizes each cover to PX pixels once; the data URIs live in placeholders.json and go to
// every account in one response, so even a first visit has them before any cover arrives.
// An admin's client fills the file in batches (POST /niche/placeholders) with its own
// credentials; the sidecar has none.
import { HttpError } from './albums.ts'

export const PX = 16
export const BATCH = 50
// A 16 px WebP is a few hundred bytes. Anything larger is not a thumbnail: store nothing.
const MAX_BYTES = 4096
// Cover ids: al-<id>_<hash>, ar-<id>_<hash>. An alphanumeric first character rules out "__proto__".
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const IMAGE_TYPE = /^image\/[a-z0-9.+-]+$/

export interface PlaceholderFile {
  version: 1
  /** Cover id -> data URI, or '' when Navidrome had nothing usable (not retried). */
  covers: Record<string, string>
}

export const emptyPlaceholders = (): PlaceholderFile => ({ version: 1, covers: {} })

/** The body of a POST: every cover id the library has now. */
export function coverIds(body: unknown): string[] {
  const ids = (body as { ids?: unknown } | null)?.ids
  if (!Array.isArray(ids) || ids.length > 50_000 || !ids.every((id) => typeof id === 'string' && ID.test(id)))
    throw new HttpError(400, 'expected { ids: [coverId] }')
  return ids
}

/** One cover as a data URI, or '' when the answer is not a small image. Throws when Navidrome is unreachable. */
export async function fetchPlaceholder(url: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(10_000) })
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim()
  if (!res.ok || !IMAGE_TYPE.test(type)) return ''
  const bytes = Buffer.from(await res.arrayBuffer())
  return bytes.length <= MAX_BYTES ? `data:${type};base64,${bytes.toString('base64')}` : ''
}

/** Drops entries for covers the library no longer has, then adds the new ones. */
export function merge(file: PlaceholderFile, ids: string[], added: Record<string, string>) {
  const keep = new Set(ids)
  for (const id of Object.keys(file.covers)) if (!keep.has(id)) delete file.covers[id]
  Object.assign(file.covers, added)
}
