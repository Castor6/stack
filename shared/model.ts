export const MAX_FILE_BYTES = 64 * 1024 * 1024
export const NAME_LIMIT = 14
export const MIN_PASSWORD = 8
export const TRASH_DAYS = 30
export const TRASH_MS = TRASH_DAYS * 24 * 60 * 60 * 1000
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000
export const RENEW_INTERVAL = 24 * 60 * 60 * 1000
export const TYPES = {
  JPEG: 'image/jpeg',
  PNG: 'image/png',
  WebP: 'image/webp',
  HEIC: 'image/heic',
} as const
export type Format = keyof typeof TYPES

export interface Photo {
  id: string
  albumId: string
  version: string
  name: string
  format: Format
  width: number
  height: number
  bytes: number
  createdAt: number
  note: string
  position: number
  // This is the access scope of the containing album, never an attribute of the original.
  isPrivate: boolean
  alsoInNormalAlbum?: true
  entryId?: string
}

export interface Album {
  id: string
  name: string
  note: string
  isPrivate: boolean
  createdAt: number
  count: number
  cover: Photo | null
  customCover: boolean
}

export interface LibrarySummary {
  albums: Album[]
  normalCount: number
  privateCount: number
}
export interface AlbumView extends Album {
  photos: Photo[]
}
export type NewAlbum = Pick<Album, 'name' | 'note' | 'isPrivate'>
export type PhotoEdit = Pick<Photo, 'note'> | Pick<Photo, 'position'>
export type Organize =
  | { action: 'link' | 'move' | 'merge'; photoIds: string[]; targetId: string; allowPublic?: boolean }
  | { action: 'split'; photoIds: string[]; name: string; isPrivate?: boolean; allowPublic?: boolean }
  | { action: 'privacy'; photoIds: string[]; isPrivate: boolean; allowPublic?: boolean }
  | { action: 'remove' | 'delete'; photoIds: string[]; lastIds?: string[] }
export interface ExistingSelection {
  albumId: string
  photoIds: string[]
}
export interface RemovalPlan {
  lastIds: string[]
}
export interface TrashItem extends Photo {
  entryId: string
  albumName: string
  deletedAt: number
  expiresAt: number
}
export type AlbumEdit = { note: string } | { name: string } | { coverId: string | null }
export interface Profile {
  username: string
  hasPin: boolean
  protection: boolean
  privacyRevision: number
}
export interface Session extends Profile {
  privateKey?: string
  key: string
  expiresAt: number
}
export interface Grant {
  key: string
  token: string
}
