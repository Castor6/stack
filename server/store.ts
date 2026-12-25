import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import type { NewAlbum } from '../shared/model.js'
export function transaction<T>(db: DatabaseSync, action: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = action()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function openDatabase(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(directory, 'stack.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    transaction(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS owner (
          id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL, password TEXT NOT NULL,
          pin TEXT NOT NULL, normalKey TEXT NOT NULL, privateKey TEXT NOT NULL,
          initial INTEGER NOT NULL DEFAULT 0, protection INTEGER NOT NULL DEFAULT 1 CHECK(protection IN (0,1)),
          privacyRevision INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        CREATE TABLE IF NOT EXISTS sessions (
          digest TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS attempts (
          kind TEXT PRIMARY KEY, failures INTEGER NOT NULL, retryAt INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS albums (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT NOT NULL,
          isPrivate INTEGER NOT NULL CHECK (isPrivate IN (0,1)), createdAt INTEGER NOT NULL
        ) STRICT;
      `)
      const ownerColumns = db.prepare('PRAGMA table_info(owner)').all()
      if (!ownerColumns.some((c) => c.name === 'initial'))
        db.exec('ALTER TABLE owner ADD COLUMN initial INTEGER NOT NULL DEFAULT 0')
      if (!ownerColumns.some((c) => c.name === 'protection'))
        db.exec(
          'ALTER TABLE owner ADD COLUMN protection INTEGER NOT NULL DEFAULT 1 CHECK(protection IN (0,1))',
        )
      if (!ownerColumns.some((c) => c.name === 'privacyRevision'))
        db.exec('ALTER TABLE owner ADD COLUMN privacyRevision INTEGER NOT NULL DEFAULT 0')
      const legacy = db
        .prepare('PRAGMA table_info(photos)')
        .all()
        .some((c) => c.name === 'albumId')
      if (legacy) db.exec('ALTER TABLE photos RENAME TO legacy_photos')
      db.exec(`
        CREATE TABLE IF NOT EXISTS photos (
          id TEXT PRIMARY KEY, version TEXT NOT NULL, name TEXT NOT NULL, format TEXT NOT NULL,
          width INTEGER NOT NULL, height INTEGER NOT NULL, bytes INTEGER NOT NULL,
          createdAt INTEGER NOT NULL, uploadId TEXT NOT NULL UNIQUE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS album_items (
          seq INTEGER PRIMARY KEY, albumId TEXT NOT NULL REFERENCES albums(id),
          photoId TEXT NOT NULL REFERENCES photos(id), note TEXT NOT NULL DEFAULT '',
          position REAL NOT NULL DEFAULT 0.5 CHECK(position BETWEEN 0 AND 1),
          UNIQUE(albumId, photoId)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS item_order ON album_items(albumId,seq);
        CREATE INDEX IF NOT EXISTS item_photo ON album_items(photoId);
      `)
      // Preserve the original upload order, versions and file paths during the one-time migration.
      if (legacy)
        db.exec(`
        INSERT INTO photos SELECT id,version,name,format,width,height,bytes,createdAt,uploadId FROM legacy_photos;
        INSERT INTO album_items(albumId,photoId,note,position)
          SELECT albumId,id,note,position FROM legacy_photos ORDER BY rowid;
        DROP TABLE legacy_photos;
      `)
      const albumColumns = db.prepare('PRAGMA table_info(albums)').all()
      if (!albumColumns.some((c) => c.name === 'sortOrder'))
        db.exec(
          'ALTER TABLE albums ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0; UPDATE albums SET sortOrder=rowid',
        )
      if (!albumColumns.some((c) => c.name === 'coverId'))
        db.exec('ALTER TABLE albums ADD COLUMN coverId TEXT')
      if (
        !db
          .prepare('PRAGMA table_info(album_items)')
          .all()
          .some((c) => c.name === 'sortOrder')
      )
        db.exec(
          'ALTER TABLE album_items ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0; UPDATE album_items SET sortOrder=seq',
        )
      db.exec(`
        CREATE INDEX IF NOT EXISTS album_order ON albums(sortOrder);
        CREATE INDEX IF NOT EXISTS sorted_items ON album_items(albumId,sortOrder);
        CREATE TRIGGER IF NOT EXISTS clear_cover AFTER DELETE ON album_items BEGIN
          UPDATE albums SET coverId=NULL WHERE id=OLD.albumId AND coverId=OLD.photoId;
        END;
        CREATE TABLE IF NOT EXISTS trash (
          entryId TEXT PRIMARY KEY, photoId TEXT NOT NULL UNIQUE REFERENCES photos(id),
          albumId TEXT NOT NULL, albumName TEXT NOT NULL, isPrivate INTEGER NOT NULL CHECK(isPrivate IN (0,1)),
          note TEXT NOT NULL, position REAL NOT NULL, sortOrder INTEGER NOT NULL, deletedAt INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS trash_time ON trash(deletedAt);
        CREATE TABLE IF NOT EXISTS pending_purges (photoId TEXT PRIMARY KEY) STRICT;
      `)
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function insertAlbum(db: DatabaseSync, id: string, input: NewAlbum) {
  db.prepare(
    `INSERT INTO albums(id,name,note,isPrivate,createdAt,sortOrder)
    VALUES(?,?,?,?,?,(SELECT COALESCE(MAX(sortOrder),0)+1 FROM albums))`,
  ).run(id, input.name, input.note, +input.isPrivate, Date.now())
}

export function appendItem(db: DatabaseSync) {
  const statement = db.prepare(`INSERT INTO album_items(albumId,photoId,note,position,sortOrder)
    VALUES(?,?,?,?,(SELECT COALESCE(MAX(sortOrder),0)+1 FROM album_items WHERE albumId=?))`)
  return (albumId: string, photoId: string, note = '', position = 0.5) =>
    statement.run(albumId, photoId, note, position, albumId)
}
