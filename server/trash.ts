import type { DatabaseSync } from 'node:sqlite'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { TRASH_MS, type TrashItem } from '../shared/model.js'
import { ApiError, missing } from './error.js'
import { appendItem, insertAlbum, transaction } from './store.js'

const query = `SELECT p.id,p.version,p.name,p.format,p.width,p.height,p.bytes,p.createdAt,
  t.entryId,t.albumId,t.albumName,t.isPrivate,t.note,t.position,t.deletedAt
  FROM trash t JOIN photos p ON p.id=t.photoId
  WHERE (t.isPrivate=0 OR ?) AND t.deletedAt>?`

type TrashRow = Omit<TrashItem, 'isPrivate' | 'expiresAt' | 'alsoInNormalAlbum'> & { isPrivate: number }
function toItem(row: TrashRow): TrashItem {
  return { ...row, isPrivate: Boolean(row.isPrivate), expiresAt: row.deletedAt + TRASH_MS }
}

export class Trash {
  constructor(
    private db: DatabaseSync,
    private directory: string,
  ) {}

  list(unlocked: boolean) {
    const rows = this.db
      .prepare(query + ' ORDER BY t.deletedAt DESC,t.sortOrder,t.rowid')
      .all(+unlocked, Date.now() - TRASH_MS) as TrashRow[]
    return rows.map(toItem)
  }

  item(entryId: string, unlocked: boolean) {
    const row = this.db
      .prepare(query + ' AND t.entryId=?')
      .get(+unlocked, Date.now() - TRASH_MS, entryId)
    return row ? toItem(row as TrashRow) : missing()
  }

  private selected(entryIds: string[], unlocked: boolean) {
    const ids = new Set(entryIds)
    if (!ids.size || ids.size !== entryIds.length) throw new ApiError(400, '请选择要处理的照片')
    const find = this.db.prepare(query + ' AND t.entryId=?')
    const cutoff = Date.now() - TRASH_MS
    return entryIds.map((id) => {
      const row = find.get(+unlocked, cutoff, id)
      if (!row) missing()
      return toItem(row as TrashRow)
    })
  }

  restore(entryIds: string[], unlocked: boolean, targetId?: string) {
    return transaction(this.db, () => {
      const photos = this.selected(entryIds, unlocked)
      const find = this.db.prepare('SELECT isPrivate FROM albums WHERE id=? AND (isPrivate=0 OR ?)')
      const append = appendItem(this.db)
      const remove = this.db.prepare('DELETE FROM trash WHERE entryId=?')
      for (const photo of photos) {
        const id = targetId ?? photo.albumId
        const album = find.get(id, +unlocked)
        if (!album) {
          if (targetId) missing()
          insertAlbum(this.db, id, { name: photo.albumName, note: '', isPrivate: photo.isPrivate })
        } else if (Boolean(album.isPrivate) !== photo.isPrivate) {
          throw new ApiError(409, '请还原到相同类型的相册')
        }
        remove.run(photo.entryId)
        append(id, photo.id, photo.note, photo.position)
      }
      return { restored: photos.length }
    })
  }

  // Commit a durable unlink job together with the metadata change. A failed unlink
  // or a crash must never delete an active file or strand an untracked original.
  private enqueue(ids: string[]) {
    const queue = this.db.prepare('INSERT INTO pending_purges(photoId) VALUES(?)')
    const remove = this.db.prepare('DELETE FROM trash WHERE photoId=?')
    const drop = this.db.prepare('DELETE FROM photos WHERE id=?')
    for (const id of ids) {
      if (remove.run(id).changes !== 1) missing()
      drop.run(id)
      queue.run(id)
    }
  }

  async purge(entryIds: string[], unlocked: boolean) {
    transaction(this.db, () => {
      const photos = this.selected(entryIds, unlocked)
      this.enqueue(photos.map((p) => p.id))
    })
    await this.drain()
    return { purged: entryIds.length }
  }

  async sweep() {
    transaction(this.db, () => {
      const expired = this.db
        .prepare('SELECT photoId FROM trash WHERE deletedAt<=?')
        .all(Date.now() - TRASH_MS)
      this.enqueue(expired.map((row) => String(row.photoId)))
    })
    await this.drain()
  }

  private async drain() {
    const done = this.db.prepare('DELETE FROM pending_purges WHERE photoId=?')
    for (const row of this.db.prepare('SELECT photoId FROM pending_purges').all()) {
      const id = String(row.photoId)
      if (!/^[a-z0-9_-]+$/i.test(id)) continue
      try {
        await unlink(join(this.directory, id))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          console.warn('原图暂时无法清理，将在下次清理时重试。')
          continue
        }
      }
      done.run(id)
    }
  }
}
