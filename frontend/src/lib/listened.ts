// Which albums the owner marked as listened: the sidecar's listened.json.
// Superseded by ratings ("unlistened" now means unrated), so the UI no longer shows or
// edits it. The store stays so the file keeps following retags and nothing is lost.
import type { ListenedEntry } from '../api/niche'
import { createAlbumStore } from './albumState'

export const listenedStore = createAlbumStore<ListenedEntry>((niche) => niche.listened())
