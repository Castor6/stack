import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Library, openDatabase } from '../server/db.js'
import { account, setup } from './support.js'

test('legacy album migration preserves order, cover, edits and old owner on every restart', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'stack-legacy-'))
  const old = new DatabaseSync(join(directory, 'stack.sqlite'))
  old.exec(`
    CREATE TABLE owner(id INTEGER PRIMARY KEY, username TEXT, password TEXT, pin TEXT,normalKey TEXT,privateKey TEXT);
    INSERT INTO owner VALUES (1,'prior','hash','pin','normal','private');
    CREATE TABLE albums(id TEXT PRIMARY KEY,name TEXT,note TEXT,isPrivate INTEGER,createdAt INTEGER);
    INSERT INTO albums VALUES('a','春','春日',1,1);
    CREATE TABLE photos(id TEXT PRIMARY KEY,albumId TEXT REFERENCES albums(id),version TEXT,name TEXT,format TEXT,width INTEGER,height INTEGER,bytes INTEGER,createdAt INTEGER,note TEXT,position REAL,uploadId TEXT UNIQUE);
    CREATE INDEX album_photos ON photos(albumId);
    INSERT INTO photos VALUES('b','a','v1','1.jpg','JPEG',2,3,4,5,'第一张',0.23,'u1'),('a','a','v2','2.jpg','JPEG',2,3,4,5,'第二张',0.77,'u2');`)
  old.close()
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(directory)
    try {
      const library = new Library(db)
      const view = library.view('a', true)
      assert.equal(view.cover?.id, 'b')
      assert.equal(view.cover?.position, 0.23)
      assert.deepEqual(
        view.photos.map((p) => [p.id, p.note, p.version]),
        [
          ['b', '第一张', 'v1'],
          ['a', '第二张', 'v2'],
        ],
      )
      assert.equal(library.byUpload('u2', 'a', true)?.position, 0.77)
      assert.deepEqual(library.list(false), [])
      const owner = db.prepare('SELECT * FROM owner').get()!
      assert.equal(owner.initial, 0)
      assert.equal(owner.protection, 1)
      assert.equal(owner.privacyRevision, 0)
      assert.equal(owner.pin, 'pin')
      assert.equal(owner.privateKey, 'private')
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    } finally {
      db.close()
    }
  }
})

test('organizing albums is atomic, keeps independent edits and respects album grants', async (t) => {
  const { app, options, cleanup } = await setup()
  const db = openDatabase(options.dbDir)
  t.after(async () => {
    db.close()
    await app.close()
    cleanup()
  })
  const library = new Library(db)
  const a = library.create({ name: '甲', note: '旧相册', isPrivate: false }, false)
  const b = library.create({ name: '乙', note: '目标', isPrivate: false }, false)
  const hidden = library.create({ name: '隐', note: '', isPrivate: true }, true)
  const ids = [randomUUID(), randomUUID()]
  for (const id of ids)
    library.add(
      {
        id,
        name: '1.jpg',
        albumId: a.id,
        isPrivate: false,
        width: 1,
        height: 1,
        bytes: 100,
        version: randomUUID(),
        format: 'JPEG',
        createdAt: 1,
        position: 0.5,
        note: '',
      },
      randomUUID(),
    )
  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { 'x-stack': '1' },
    payload: { username: account.username, password: account.password },
  })
  const headers = { 'x-stack': '1', cookie: 'stack_session=' + login.cookies[0].value }
  const token = (
    await app.inject({ method: 'POST', url: '/api/unlock', payload: { pin: account.pin }, headers })
  ).json().token
  const organize = (payload: object, grant = false) =>
    app.inject({
      method: 'POST',
      url: '/api/albums/' + a.id + '/organize',
      headers: { ...headers, ...(grant ? { 'x-stack-grant': token } : {}) },
      payload,
    })
  const long = '照片日记\n'.repeat(5000) + '尾'
  const update = (url: string, note: string) =>
    app.inject({ method: 'PATCH', url: '/api/' + url, payload: { note }, headers })
  assert.equal((await update('albums/' + a.id, long)).json().note, long)
  const one = 'photos/' + ids[0]
  assert.equal((await update(one + '?albumId=' + a.id, long)).json().note, long)
  const link = { action: 'link', targetId: b.id, photoIds: [ids[0]] }
  assert.equal((await organize({ ...link, targetId: hidden.id })).statusCode, 404)
  assert.equal((await organize({ ...link, targetId: hidden.id }, true)).statusCode, 200)
  assert.equal(library.view(hidden.id, true).photos[0].note, long)
  assert.equal(library.summary(true).privateCount, 0)
  library.organize(hidden.id, { action: 'remove', photoIds: [ids[0]] }, true)
  assert.equal((await organize({ ...link, photoIds: [...ids, randomUUID()] })).statusCode, 409)
  assert.equal(library.album(b.id, false).count, 0)
  assert.equal((await organize(link)).statusCode, 200)
  assert.equal(library.summary(false).normalCount, 2)
  assert.equal(library.album(b.id, false).cover?.note, long)
  assert.equal((await update(one, 'ambiguous')).statusCode, 409)
  assert.equal((await update(one + '?albumId=' + b.id, '其他备注')).statusCode, 200)
  library.edit(ids[0], { position: 0.1 }, false, b.id)
  assert.equal((await organize(link)).statusCode, 200)
  assert.equal(library.album(a.id, false).cover?.position, 0.5)
  assert.equal(library.album(a.id, false).cover?.note, long)
  assert.equal(library.album(b.id, false).cover?.note, '其他备注')
  assert.equal(library.album(b.id, false).count, 1)
  assert.equal((await organize({ action: 'remove', photoIds: ids })).statusCode, 409)
  assert.equal(library.album(a.id, false).count, 2)
  assert.equal((await organize({ action: 'remove', photoIds: [ids[0]] })).statusCode, 200)
  assert.equal(library.album(a.id, false).count, 1)
  const split = await organize({ action: 'split', name: '新', photoIds: [ids[1]] })
  assert.equal(split.statusCode, 200)
  const c = split.json().targetId
  assert.equal(library.album(c, false).cover?.id, ids[1])
  library.organize(c, { action: 'move', targetId: a.id, photoIds: [ids[1]] }, false)
  library.organize(b.id, { ...link, action: 'link', targetId: a.id }, false)
  assert.equal((await organize({ ...link, action: 'merge' })).statusCode, 409)
  assert.equal((await organize({ ...link, action: 'merge', photoIds: ids })).statusCode, 200)
  assert.equal(library.list(false, a.id).length, 0)
  assert.equal(library.album(b.id, false).note, '目标\n\n' + long)
  assert.equal(library.album(b.id, false).cover?.position, 0.1)
  assert.equal(library.album(b.id, false).count, 2)
  assert.equal(db.prepare('SELECT count(*) n FROM photos').get()?.n, 2)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})
