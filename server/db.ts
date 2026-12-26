import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type {
  Album,
  NewAlbum,
  Photo,
  PhotoEdit,
  AlbumView,
  Organize,
  LibrarySummary,
  AlbumEdit,
  ExistingSelection,
} from '../shared/model.js'
import { ApiError, missing } from './error.js'
import { transaction, insertAlbum, appendItem } from './store.js'
export { openDatabase, transaction } from './store.js'

const projection = `SELECT p.id,p.version,p.name,p.format,p.width,p.height,p.bytes,p.createdAt,
  i.albumId,i.note,i.position,a.isPrivate,
  CASE WHEN a.isPrivate THEN EXISTS (
    SELECT 1 FROM album_items other JOIN albums visible ON visible.id=other.albumId
    WHERE other.photoId=i.photoId AND visible.isPrivate=0
  ) ELSE 0 END AS shared
  FROM album_items i
  JOIN photos p ON p.id=i.photoId JOIN albums a ON i.albumId=a.id`
type PhotoRow = Omit<Photo, 'isPrivate' | 'alsoInNormalAlbum'> & { isPrivate: number; shared: number }
type AlbumRow = Omit<Album, 'isPrivate' | 'cover' | 'customCover'> & {
  isPrivate: number
  coverId: string | null
  firstId: string | null
}
function toPhoto({ shared, ...row }: PhotoRow): Photo {
  const photo: Photo = { ...row, isPrivate: Boolean(row.isPrivate) }
  if (shared) photo.alsoInNormalAlbum = true
  return photo
}

function combine(target: string, source: string) {
  if (!source || source === target) return target
  return target ? target + '\n\n' + source : source
}

type Item = { photoId: string; note: string; position: number; sortOrder: number }
function changed(): never {
  throw new ApiError(409, '相册内容已更新，请重新选择照片')
}
function checkPrivacy(actual: boolean, expected?: boolean) {
  if (expected !== undefined && actual !== expected)
    throw new ApiError(409, '相册类型已更新，请确认后重试')
}
function sameIds(actual: string[], expected: string[]) {
  const ids = new Set(actual)
  return (
    actual.length === expected.length &&
    ids.size === expected.length &&
    expected.every((id) => ids.has(id))
  )
}

export class Library {
  constructor(private db: DatabaseSync) {}

  photo(id: string, unlocked: boolean, albumId?: string): Photo {
    const row = this.db
      .prepare(
        projection +
          ' WHERE i.photoId=? AND (a.isPrivate=0 OR ?) AND (? IS NULL OR i.albumId=?) LIMIT 1',
      )
      .get(id, +unlocked, albumId ?? null, albumId ?? null)
    return row ? toPhoto(row as PhotoRow) : missing()
  }

  list(unlocked: boolean, id?: string): Album[] {
    const rows = this.db
      .prepare(
        `
      SELECT a.id,a.name,a.note,a.isPrivate,a.createdAt,a.coverId,
      (SELECT count(*) FROM album_items WHERE albumId=a.id) AS count,
      (SELECT photoId FROM album_items WHERE albumId=a.id ORDER BY sortOrder,seq LIMIT 1) AS firstId
      FROM albums a WHERE (isPrivate=0 OR ?) AND (? IS NULL OR id=?) ORDER BY a.sortOrder DESC,a.rowid DESC
    `,
      )
      .all(+unlocked, id ?? null, id ?? null) as AlbumRow[]
    return rows.map(({ coverId, firstId, ...row }) => {
      const cover = coverId ?? firstId
      return {
        ...row,
        isPrivate: Boolean(row.isPrivate),
        customCover: !!coverId,
        cover: cover ? this.photo(cover, unlocked, row.id) : null,
      }
    })
  }

  summary(unlocked: boolean): LibrarySummary {
    const counts = this.db
      .prepare(
        `
      SELECT isPrivate,count(*) AS total FROM (
        SELECT min(a.isPrivate) AS isPrivate FROM album_items i
        JOIN albums a ON a.id=i.albumId WHERE (a.isPrivate=0 OR ?) GROUP BY i.photoId
      ) GROUP BY isPrivate
    `,
      )
      .all(+unlocked)
    return {
      albums: this.list(unlocked),
      normalCount: Number(counts.find((c) => c.isPrivate === 0)?.total ?? 0),
      privateCount: Number(counts.find((c) => c.isPrivate === 1)?.total ?? 0),
    }
  }

  album(id: string, unlocked: boolean, expectedPrivate?: boolean) {
    const album = this.list(unlocked, id)[0] ?? missing()
    checkPrivacy(album.isPrivate, expectedPrivate)
    return album
  }

  view(id: string, unlocked: boolean): AlbumView {
    const album = this.album(id, unlocked)
    const rows = this.db
      .prepare(projection + ' WHERE i.albumId=? ORDER BY i.sortOrder,i.seq')
      .all(id) as PhotoRow[]
    return { ...album, photos: rows.map(toPhoto) }
  }

  create(input: NewAlbum, unlocked: boolean) {
    if (input.isPrivate && !unlocked) missing()
    const id = randomUUID()

    insertAlbum(this.db, id, input)
    return this.album(id, unlocked)
  }

  update(id: string, input: AlbumEdit, unlocked: boolean, expectedPrivate?: boolean) {
    this.album(id, unlocked, expectedPrivate)
    if ('coverId' in input) {
      if (input.coverId) this.photo(input.coverId, unlocked, id)
      this.db.prepare('UPDATE albums SET coverId=? WHERE id=?').run(input.coverId, id)
    } else if ('name' in input)
      this.db.prepare('UPDATE albums SET name=? WHERE id=?').run(input.name, id)
    else this.db.prepare('UPDATE albums SET note=? WHERE id=?').run(input.note, id)
    return this.album(id, unlocked)
  }

  orderAlbums(ids: string[], unlocked: boolean) {
    return transaction(this.db, () => {
      const rows = this.db
        .prepare(
          'SELECT id,sortOrder FROM albums WHERE (isPrivate=0 OR ?) ORDER BY sortOrder DESC,rowid DESC',
        )
        .all(+unlocked)
      if (
        !sameIds(
          ids,
          rows.map((row) => String(row.id)),
        )
      )
        changed()
      // Only reshuffle visible slots. Locked clients never need to know hidden positions.
      const set = this.db.prepare('UPDATE albums SET sortOrder=? WHERE id=?')
      ids.forEach((id, i) => set.run(rows[i].sortOrder, id))
      return { ok: true }
    })
  }

  orderPhotos(id: string, ids: string[], unlocked: boolean) {
    return transaction(this.db, () => {
      this.album(id, unlocked)
      const rows = this.db.prepare('SELECT photoId FROM album_items WHERE albumId=?').all(id)
      if (
        !sameIds(
          ids,
          rows.map((row) => String(row.photoId)),
        )
      )
        changed()
      const set = this.db.prepare('UPDATE album_items SET sortOrder=? WHERE albumId=? AND photoId=?')
      ids.forEach((photoId, i) => set.run(i + 1, id, photoId))
      return { ok: true }
    })
  }

  edit(id: string, input: PhotoEdit, unlocked: boolean, albumId?: string, expectedPrivate?: boolean) {
    const photo = this.photo(id, unlocked, albumId)
    checkPrivacy(photo.isPrivate, expectedPrivate)
    // Older clients can edit a single membership, but must never guess between albums.
    if (
      !albumId &&
      this.db
        .prepare(
          'SELECT 1 FROM album_items i JOIN albums a ON a.id=i.albumId WHERE i.photoId=? AND i.albumId<>? AND (a.isPrivate=0 OR ?)',
        )
        .get(id, photo.albumId, +unlocked)
    )
      throw new ApiError(409, '请刷新页面后从对应相册编辑')
    if ('note' in input)
      this.db
        .prepare('UPDATE album_items SET note=? WHERE photoId=? AND albumId=?')
        .run(input.note, id, photo.albumId)
    else
      this.db
        .prepare('UPDATE album_items SET position=? WHERE photoId=? AND albumId=?')
        .run(input.position, id, photo.albumId)
    return this.photo(id, unlocked, photo.albumId)
  }

  byUpload(uploadId: string, albumId: string, unlocked: boolean) {
    const row = this.db.prepare('SELECT id FROM photos WHERE uploadId=?').get(uploadId)
    return row ? this.photo(row.id as string, unlocked, albumId) : undefined
  }

  add(photo: Photo, uploadId: string) {
    const { id, albumId, version, name, format, width, height, bytes, createdAt } = photo
    transaction(this.db, () => {
      this.db
        .prepare('INSERT INTO photos VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id, version, name, format, width, height, bytes, createdAt, uploadId)
      appendItem(this.db)(albumId, id)
    })
  }

  private selection(id: string, ids: string[], whole = false) {
    const selected = new Set(ids)
    const items = this.db
      .prepare(
        'SELECT photoId,note,position,sortOrder FROM album_items WHERE albumId=? ORDER BY sortOrder,seq',
      )
      .all(id) as Item[]
    const rows = items.filter((row) => selected.has(row.photoId))
    if (
      (!whole && !rows.length) ||
      rows.length !== ids.length ||
      (whole && items.length !== rows.length)
    )
      changed()
    return rows
  }

  private lastVisible(id: string, rows: Item[], unlocked: boolean) {
    const other = this.db.prepare(`SELECT 1 FROM album_items i JOIN albums a ON a.id=i.albumId
      WHERE i.photoId=? AND i.albumId<>? AND (a.isPrivate=0 OR ?) LIMIT 1`)
    return rows.filter((row) => !other.get(row.photoId, id, +unlocked)).map((row) => row.photoId)
  }

  removalPlan(id: string, photoIds: string[], whole: boolean, unlocked: boolean) {
    this.album(id, unlocked)
    const rows = this.selection(id, photoIds, whole)
    return { lastIds: this.lastVisible(id, rows, unlocked) }
  }

  private remove(
    source: Album,
    rows: Item[],
    whole: boolean,
    lastIds: string[] | undefined,
    unlocked: boolean,
  ) {
    // Never report a hidden membership to a locked client, even in a confirmation.
    const last = this.lastVisible(source.id, rows, unlocked)
    if ((whole && !lastIds) || !sameIds(lastIds ?? [], last))
      throw new ApiError(409, '照片的归属可能已变化，请重新确认移除范围')
    const remove = this.db.prepare('DELETE FROM album_items WHERE albumId=? AND photoId=?')
    const trash = this.db
      .prepare(`INSERT INTO trash(entryId,photoId,albumId,albumName,isPrivate,note,position,sortOrder,deletedAt)
      SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM album_items WHERE photoId=?)`)
    const now = Date.now()
    for (const row of rows) {
      remove.run(source.id, row.photoId)
      trash.run(
        randomUUID(),
        row.photoId,
        source.id,
        source.name,
        +source.isPrivate,
        row.note,
        row.position,
        row.sortOrder,
        now,
        row.photoId,
      )
    }
    if (whole) this.db.prepare('DELETE FROM albums WHERE id=?').run(source.id)
    return { added: 0, forgetIds: source.isPrivate ? last : this.lastVisible(source.id, rows, false) }
  }

  private transfer(
    source: Album,
    target: Album,
    rows: Item[],
    action: 'link' | 'move' | 'merge' | 'split',
    allowPublic = false,
  ) {
    if (target.id === source.id) throw new ApiError(400, '请选择其他相册')
    const exposing = source.isPrivate && !target.isPrivate
    if (exposing && !allowPublic) throw new ApiError(409, '请先确认照片将可在普通相册中查看')
    let added = 0
    const existing = this.db.prepare('SELECT note FROM album_items WHERE albumId=? AND photoId=?')
    const append = appendItem(this.db)
    const update = this.db.prepare('UPDATE album_items SET note=? WHERE albumId=? AND photoId=?')
    const remove = this.db.prepare('DELETE FROM album_items WHERE albumId=? AND photoId=?')
    for (const row of rows) {
      const match = existing.get(target.id, row.photoId)
      if (!match) {
        // Linking out of a private album must not silently copy its caption.
        append(target.id, row.photoId, exposing && action === 'link' ? '' : row.note, row.position)
        added++
      } else if (action !== 'link')
        update.run(combine(String(match.note), row.note), target.id, row.photoId)
      if (action !== 'link') remove.run(source.id, row.photoId)
    }
    if (action === 'merge') {
      this.db
        .prepare('UPDATE albums SET note=? WHERE id=?')
        .run(combine(target.note, source.note), target.id)
      this.db.prepare('DELETE FROM albums WHERE id=?').run(source.id)
    }
    return added
  }

  addExisting(id: string, groups: ExistingSelection[], unlocked: boolean, allowPublic = false) {
    return transaction(this.db, () => {
      const target = this.album(id, unlocked)
      let added = 0
      for (const { albumId, photoIds } of groups) {
        const source = this.album(albumId, unlocked)
        const rows = this.selection(albumId, photoIds)
        added += this.transfer(source, target, rows, 'link', allowPublic)
      }
      return { added }
    })
  }

  organize(id: string, input: Organize, unlocked: boolean) {
    return transaction(this.db, () => {
      const { action, photoIds } = input
      if (action === 'privacy' && !unlocked) missing()
      const source = this.album(id, unlocked)
      const whole = action === 'merge' || action === 'delete' || action === 'privacy'
      const rows = this.selection(id, photoIds, whole)
      if (action === 'privacy') {
        if (source.isPrivate === input.isPrivate) throw new ApiError(409, '相册类型已更新，请刷新后重试')
        if (!input.isPrivate && !input.allowPublic)
          throw new ApiError(409, '请先确认相册、照片和备注将可在普通相册中查看')
        this.db.prepare('UPDATE albums SET isPrivate=? WHERE id=?').run(+input.isPrivate, id)
        return { added: 0, forgetIds: input.isPrivate ? this.lastVisible(id, rows, false) : [] }
      }
      if ('targetId' in input || input.action === 'split') {
        const target =
          input.action === 'split'
            ? this.create(
                { name: input.name, note: '', isPrivate: input.isPrivate ?? source.isPrivate },
                unlocked,
              )
            : this.album(input.targetId, unlocked)
        const added = this.transfer(source, target, rows, input.action, input.allowPublic)
        const forgetIds =
          !source.isPrivate && target.isPrivate && input.action !== 'link'
            ? this.lastVisible(id, rows, false)
            : []
        return { targetId: target.id, added, forgetIds }
      }
      return this.remove(source, rows, action === 'delete', input.lastIds, unlocked)
    })
  }
}
