import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setup, account, fixture } from './support.js'
import { Library, openDatabase } from '../server/db.js'
import { Trash } from '../server/trash.js'
import { TRASH_MS, type Album, type Photo } from '../shared/model.js'

async function environment(t: TestContext) {
  const { app, options, cleanup } = await setup()
  const db = openDatabase(options.dbDir)
  const library = new Library(db)
  const trash = new Trash(db, options.photos)
  t.after(async () => {
    db.close()
    await app.close()
    cleanup()
  })
  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { 'x-stack': '1' },
    payload: { username: account.username, password: account.password },
  })
  const headers = { 'x-stack': '1', cookie: 'stack_session=' + login.cookies[0].value }
  const token = (
    await app.inject({ method: 'POST', url: '/api/unlock', headers, payload: { pin: account.pin } })
  ).json().token
  const call = (
    url: string,
    payload?: object,
    grant = false,
    method: 'POST' | 'PATCH' | 'PUT' | 'GET' = payload ? 'POST' : 'GET',
  ) =>
    app.inject({
      method,
      url: '/api/' + url,
      headers: { ...headers, ...(grant ? { 'x-stack-grant': token } : {}) },
      payload,
    })
  const album = (name: string, isPrivate = false) =>
    library.create({ name, note: name + '备注', isPrivate }, true)
  const bytes = await fixture()
  const path = (id: string) => join(options.photos, id)
  function add(a: Album, name = '照片.jpg') {
    const id = randomUUID()
    const p: Photo = {
      id,
      albumId: a.id,
      name,
      width: 800,
      height: 500,
      format: 'JPEG',
      version: randomUUID(),
      bytes: bytes.length,
      createdAt: Date.now(),
      isPrivate: a.isPrivate,
      position: 0.5,
      note: '',
    }
    writeFileSync(path(id), bytes)
    library.add(p, randomUUID())
    return p
  }
  return { app, db, library, trash, call, album, add, bytes, path, options }
}

test('album access determines original visibility, including after removal of the upload album', async (t) => {
  const { db, call, album, add, bytes, library, options } = await environment(t)
  const a = album('隐蔽', true),
    b = album('普通'),
    c = album('丙')
  const p = add(a)
  const original = 'photos/' + p.id + '/original?v=' + p.version
  const transfer = 'albums/' + a.id + '/organize'
  const link = { action: 'link', photoIds: [p.id], targetId: b.id }
  library.edit(p.id, { note: '私密文字' }, true, a.id)
  library.edit(p.id, { position: 0.25 }, true, a.id)
  assert.equal((await call(original)).statusCode, 404)
  assert.equal((await call(transfer, { ...link, allowPublic: true })).statusCode, 404)
  assert.equal((await call(transfer, link, true)).statusCode, 409)
  assert.equal((await call(transfer, { ...link, allowPublic: true }, true)).statusCode, 200)
  assert.deepEqual((await call(original)).rawPayload, bytes)
  const view = (await call('albums/' + b.id)).json()
  assert.equal(view.photos[0].note, '')
  assert.equal(view.photos[0].isPrivate, false)
  assert.equal(view.photos[0].position, 0.25)
  assert.equal((await call('albums?summary=1')).body.includes('隐蔽'), false)
  assert.equal((await call('albums?summary=1')).body.includes('私密文字'), false)
  assert.equal((await call('albums?summary=1', undefined, true)).json().privateCount, 0)
  assert.equal(
    (await call('photos/' + p.id + '?albumId=' + a.id, { note: '越权' }, false, 'PATCH')).statusCode,
    404,
  )
  library.edit(p.id, { note: '日常' }, false, b.id)
  library.edit(p.id, { position: 0.7 }, false, b.id)
  assert.equal(library.photo(p.id, true, a.id).note, '私密文字')
  assert.equal(library.photo(p.id, true, a.id).position, 0.25)
  const plan = 'albums/' + b.id + '/removal'
  assert.deepEqual((await call(plan, { whole: false, photoIds: [p.id] })).json(), { lastIds: [p.id] })
  assert.deepEqual((await call(plan, { whole: false, photoIds: [p.id] }, true)).json(), { lastIds: [] })
  const unlink = { action: 'remove', photoIds: [p.id], lastIds: [p.id] }
  assert.equal((await call('albums/' + b.id + '/organize', unlink)).statusCode, 200)
  assert.equal((await call(original)).statusCode, 404)
  assert.deepEqual((await call(original, undefined, true)).rawPayload, bytes)
  assert.deepEqual((await call('trash', undefined, true)).json(), [])
  const groups = [{ albumId: a.id, photoIds: [p.id] }]
  assert.equal((await call('albums/' + b.id + '/existing', { groups }, true)).statusCode, 409)
  assert.equal(
    (await call('albums/' + b.id + '/existing', { groups, allowPublic: true }, true)).json().added,
    1,
  )
  assert.equal(
    (
      await call(
        'albums/' + c.id + '/existing',
        { groups: [{ albumId: b.id, photoIds: [p.id] }, ...groups] },
        true,
      )
    ).statusCode,
    409,
  )
  assert.equal(library.album(c.id, false).count, 0)
  assert.equal(
    (await call(transfer, { action: 'delete', photoIds: [p.id], lastIds: [] }, true)).statusCode,
    200,
  )
  assert.deepEqual((await call(original)).rawPayload, bytes)
  assert.equal(library.album(b.id, false).count, 1)
  assert.deepEqual(readdirSync(options.photos), [p.id])
  assert.equal(db.prepare('SELECT count(*) n FROM photos').get()?.n, 1)
  assert.equal(
    db
      .prepare('PRAGMA table_info(photos)')
      .all()
      .some((row) => ['albumId', 'isPrivate', 'note', 'position'].includes(String(row.name))),
    false,
  )
})

test('privacy changes require a grant and a whole-album snapshot and preserve independent edits', async (t) => {
  const { album, add, call, library, bytes } = await environment(t)
  const a = album('湖畔')
  const b = album('分享')
  const shared = add(a)
  const only = add(a)
  const photoIds = [only.id, shared.id]
  const path = 'albums/' + a.id
  const change = (body: object, grant = true) => call(path + '/organize', body, grant)
  const hide = { action: 'privacy', photoIds, isPrivate: true }
  const show = { ...hide, isPrivate: false, allowPublic: true }
  const original = (p: Photo) => 'photos/' + p.id + '/original?v=' + p.version
  library.organize(a.id, { action: 'link', targetId: b.id, photoIds: [shared.id] }, false)
  library.edit(shared.id, { note: '本册专属' }, false, a.id)
  library.edit(shared.id, { position: 0.25 }, false, a.id)
  library.update(a.id, { coverId: shared.id }, false)
  library.orderPhotos(a.id, photoIds, false)
  const before = library.view(a.id, false)
  const summary = library.summary(false)
  assert.equal((await change(hide, false)).statusCode, 404)
  assert.equal((await change({ ...hide, photoIds: [] })).statusCode, 409)
  assert.equal((await change({ ...hide, photoIds: [only.id, only.id] })).statusCode, 409)
  assert.deepEqual((await change(hide)).json(), { added: 0, forgetIds: [only.id] })
  assert.equal((await change(hide)).statusCode, 409)
  assert.equal((await call(path)).statusCode, 404)
  assert.equal((await call(original(only))).statusCode, 404)
  assert.deepEqual((await call(original(only), undefined, true)).rawPayload, bytes)
  assert.deepEqual((await call(original(shared))).rawPayload, bytes)
  assert.equal((await call('albums?summary=1')).body.includes('本册专属'), false)
  assert.equal(library.summary(false).normalCount, 1)
  assert.equal(library.summary(true).privateCount, 1)
  const hidden = library.view(a.id, true)
  assert.equal(hidden.isPrivate, true)
  assert.ok(hidden.photos.every((photo) => photo.isPrivate))
  assert.equal(hidden.cover?.alsoInNormalAlbum, true)
  assert.equal(hidden.cover?.note, '本册专属')
  assert.equal((await change(show, false)).statusCode, 404)
  assert.equal((await change({ ...hide, isPrivate: false })).statusCode, 409)
  assert.equal((await change({ ...show, photoIds: [only.id] })).statusCode, 409)
  assert.equal((await call(path)).statusCode, 404)
  assert.deepEqual((await change(show)).json(), { added: 0, forgetIds: [] })
  assert.deepEqual(library.view(a.id, false), before)
  assert.deepEqual(library.summary(false), summary)
})

test('restoring after an album changed privacy respects the scope at deletion', async (t) => {
  const { album, add, call, library, trash } = await environment(t)
  const a = album('旅行')
  const path = 'albums/' + a.id + '/organize'
  const hide = { action: 'privacy', photoIds: [], isPrivate: true }
  const show = { ...hide, isPrivate: false, allowPublic: true }
  const discard = (ids: string[]) =>
    library.organize(a.id, { action: 'remove', photoIds: ids, lastIds: ids }, true)
  discard([add(a).id, add(a).id, add(a).id])
  const ids = trash.list(false).map((p) => p.entryId)
  assert.equal((await call(path, hide, true)).statusCode, 200)
  const secret = add(library.album(a.id, true))
  discard([secret.id])
  assert.equal(trash.list(false).length, 3)
  const explicit = { entryIds: ids, targetId: a.id }
  assert.equal((await call('trash/restore', explicit)).statusCode, 404)
  assert.equal((await call('trash/restore', explicit, true)).statusCode, 409)
  assert.equal((await call('trash/restore', { entryIds: ids.slice(0, 2) })).json().restored, 2)
  assert.equal((await call('trash/restore', { entryIds: ids.slice(2) })).json().restored, 1)
  const normal = library.list(false)
  assert.equal(normal.length, 1)
  assert.notEqual(normal[0].id, a.id)
  assert.equal(normal[0].name, a.name)
  assert.equal(normal[0].count, 3)
  assert.equal((await call(path, show, true)).statusCode, 200)
  assert.deepEqual(trash.list(false), [])
  const entryIds = [trash.list(true)[0].entryId]
  assert.equal((await call('trash/restore', { entryIds }, true)).json().restored, 1)
  assert.equal(library.album(a.id, false).count, 0)
  assert.equal(library.photo(secret.id, true).isPrivate, true)

  discard([add(a).id])
  await call('account/protection', { enabled: false, password: account.password }, false, 'PUT')
  assert.equal((await call(path, hide)).statusCode, 200)
  assert.equal((await call(path, show)).statusCode, 200)
  assert.equal(
    (await call('trash/restore', { entryIds: [trash.list(false)[0].entryId] })).statusCode,
    200,
  )
  assert.equal(library.album(a.id, false).count, 1)
})

test('manual order, rename, covers and editing survive a restart without affecting hidden slots', async (t) => {
  const { library, album, add, call, options } = await environment(t)
  const a = album('甲'),
    h = album('隐藏', true),
    b = album('乙')
  const x = add(a),
    y = add(a),
    z = add(b)
  const order = (albumIds: string[], grant = false) => call('albums/order', { albumIds }, grant, 'PUT')
  assert.equal((await order([a.id, h.id, b.id])).statusCode, 409)
  assert.equal((await order([a.id, a.id])).statusCode, 409)
  assert.equal((await order([a.id, b.id])).statusCode, 200)
  assert.deepEqual(
    library.list(true).map((a) => a.id),
    [a.id, h.id, b.id],
  )
  const edit = (body: object) => call('albums/' + a.id, body, false, 'PATCH')
  assert.equal((await edit({ name: '  ' })).statusCode, 400)
  assert.equal((await edit({ name: '更名' })).json().name, '更名')
  assert.equal((await edit({ coverId: z.id })).statusCode, 404)
  assert.equal((await edit({ coverId: x.id })).json().customCover, true)
  const photos = (photoIds: string[]) => call('albums/' + a.id + '/order', { photoIds }, false, 'PUT')
  assert.equal((await photos([y.id])).statusCode, 409)
  assert.equal((await photos([y.id, y.id])).statusCode, 409)
  assert.equal((await photos([y.id, x.id])).statusCode, 200)
  const more = add(a)
  const db = openDatabase(options.dbDir)
  try {
    const persisted = new Library(db)
    assert.deepEqual(
      persisted.list(true).map((a) => a.id),
      [a.id, h.id, b.id],
    )
    const view = persisted.view(a.id, false)
    assert.equal(view.name, '更名')
    assert.equal(view.cover?.id, x.id)
    assert.deepEqual(
      view.photos.map((p) => p.id),
      [y.id, x.id, more.id],
    )
  } finally {
    db.close()
  }
  assert.equal((await edit({ coverId: null })).json().cover.id, y.id)
  await edit({ coverId: x.id })
  library.organize(a.id, { action: 'move', photoIds: [x.id], targetId: b.id }, false)
  assert.equal(library.album(a.id, false).cover?.id, y.id)
  assert.equal(library.album(a.id, false).customCover, false)
  assert.equal((await order([a.id, b.id, h.id], true)).statusCode, 200)
  assert.deepEqual(
    library.list(true).map((a) => a.id),
    [a.id, b.id, h.id],
  )
})

test('whole album deletion checks the preview again, recycles only last references and restores edits', async (t) => {
  const { library, db, album, add, call, bytes, path } = await environment(t)
  const a = album('山'),
    b = album('海')
  const x = add(a),
    y = add(a),
    photoIds = [x.id, y.id]
  library.edit(y.id, { note: '笔记' }, false, a.id)
  library.edit(y.id, { position: 0.9 }, false, a.id)
  const link = { action: 'link' as const, targetId: b.id, photoIds: [x.id] }
  library.organize(a.id, link, false)
  const plan = await call('albums/' + a.id + '/removal', { photoIds, whole: true })
  assert.deepEqual(plan.json(), { lastIds: [y.id] })
  const remove = (body: object) => call('albums/' + a.id + '/organize', body)
  const confirm = { action: 'delete', photoIds, ...plan.json() }
  library.organize(b.id, { action: 'remove', photoIds: [x.id] }, false)
  assert.equal((await remove(confirm)).statusCode, 409)
  assert.equal(library.album(a.id, false).count, 2)
  library.organize(a.id, link, false)
  assert.equal((await remove({ ...confirm, photoIds: [y.id] })).statusCode, 409)
  assert.equal((await remove(confirm)).statusCode, 200)
  assert.equal((await call('albums/' + a.id)).statusCode, 404)
  assert.equal(library.album(b.id, false).cover?.id, x.id)
  assert.equal((await call('photos/' + y.id + '/original?v=' + y.version)).statusCode, 404)
  const [entry] = (await call('trash')).json()
  assert.equal(entry.id, y.id)
  assert.equal(entry.expiresAt - entry.deletedAt, TRASH_MS)
  assert.deepEqual((await call('trash/' + entry.entryId + '/original?v=' + y.version)).rawPayload, bytes)
  const body = { entryIds: [entry.entryId] }
  assert.equal(
    (await call('trash/restore', { entryIds: [...body.entryIds, randomUUID()] })).statusCode,
    404,
  )
  assert.equal((await call('trash/restore', body)).json().restored, 1)
  const restored = library.view(a.id, false)
  assert.equal(restored.name, '山')
  assert.equal(restored.cover?.note, '笔记')
  assert.equal(restored.cover?.position, 0.9)
  assert.deepEqual(readFileSync(path(y.id)), bytes)
  assert.deepEqual((await call('trash')).json(), [])
  assert.equal((await remove({ action: 'remove', photoIds: [y.id], lastIds: [y.id] })).statusCode, 200)
  assert.equal((await call('trash/purge', { ...body, permanent: true })).statusCode, 404)
  assert.equal((await remove({ action: 'delete', photoIds: [], lastIds: [] })).statusCode, 200)
  const again = (await call('trash')).json()[0]
  assert.equal(
    (await call('trash/restore', { entryIds: [again.entryId], targetId: b.id })).statusCode,
    200,
  )
  assert.equal(library.album(b.id, false).count, 2)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('private trash, permanent removal, expiry and interrupted file cleanup', async (t) => {
  const { library, trash, db, album, add, call, path } = await environment(t)
  const a = album('秘密', true),
    b = album('普通')
  const x = add(a),
    y = add(a),
    z = add(b)
  library.organize(a.id, { action: 'delete', photoIds: [x.id, y.id], lastIds: [x.id, y.id] }, true)
  assert.deepEqual((await call('trash')).json(), [])
  const [entry, next] = (await call('trash', undefined, true)).json()
  const body = { entryIds: [entry.entryId] }
  assert.equal((await call('trash/' + entry.entryId + '/original?v=' + x.version)).statusCode, 404)
  assert.equal((await call('trash/restore', body)).statusCode, 404)
  assert.equal((await call('trash/restore', { ...body, targetId: b.id }, true)).statusCode, 409)
  assert.equal((await call('trash/purge', body, true)).statusCode, 400)
  assert.equal((await call('trash/purge', { ...body, permanent: true })).statusCode, 404)
  assert.equal((await call('trash/purge', { ...body, permanent: true }, true)).json().purged, 1)
  assert.equal(existsSync(path(x.id)), false)
  db.prepare('UPDATE trash SET deletedAt=? WHERE entryId=?').run(Date.now() - TRASH_MS, next.entryId)
  assert.deepEqual((await call('trash', undefined, true)).json(), [])
  assert.equal((await call('trash/restore', { entryIds: [next.entryId] }, true)).statusCode, 404)
  const abandoned = randomUUID()
  writeFileSync(path(abandoned), 'pending')
  db.prepare('INSERT INTO pending_purges VALUES(?)').run(abandoned)
  await trash.sweep()
  assert.equal(existsSync(path(y.id)), false)
  assert.equal(existsSync(path(abandoned)), false)
  assert.equal(existsSync(path(z.id)), true)
  assert.deepEqual(db.prepare('SELECT * FROM pending_purges').all(), [])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('split, move and merge require access to both albums and confirmation before disclosure', async (t) => {
  const { library, album, add, call, db } = await environment(t)
  const a = album('白天'),
    b = album('夜景', true)
  const normal = add(a)
  const group = [normal.id]
  const addPrivate = { action: 'link', targetId: b.id, photoIds: group }
  const source = 'albums/' + a.id + '/organize'
  const hidden = 'albums/' + b.id + '/organize'
  assert.equal((await call(source, addPrivate, true)).statusCode, 200)
  assert.equal(library.photo(normal.id, true, b.id).alsoInNormalAlbum, true)
  assert.equal(library.photo(normal.id, false, a.id).alsoInNormalAlbum, undefined)
  assert.deepEqual((await call(source, { ...addPrivate, action: 'move' }, true)).json().forgetIds, group)
  assert.equal(library.photo(normal.id, true, b.id).alsoInNormalAlbum, undefined)
  assert.equal(library.summary(false).normalCount, 0)
  assert.equal(library.summary(true).privateCount, 1)
  library.edit(normal.id, { note: '夜景独立备注' }, true, b.id)
  for (const action of ['merge', 'move', 'split']) {
    const toNormal = action === 'split' ? { name: '新的白天', isPrivate: false } : { targetId: a.id }
    const payload = { action, photoIds: group, ...toNormal }
    assert.equal((await call(hidden, payload, true)).statusCode, 409)
    assert.equal((await call(hidden, { ...payload, allowPublic: true })).statusCode, 404)
    assert.equal(library.list(true).length, 2)
    assert.equal(library.album(a.id, true).count, 0)
    assert.equal(library.album(b.id, true).count, 1)
  }
  const split = await call(
    hidden,
    { action: 'split', photoIds: group, name: '新的白天', isPrivate: false, allowPublic: true },
    true,
  )
  const target = split.json().targetId
  assert.equal(library.album(target, false).cover?.note, '夜景独立备注')
  assert.equal(library.album(b.id, true).count, 0)
  const next = add(b)
  library.edit(next.id, { note: '星空' }, true, b.id)
  const merged = await call(
    hidden,
    { action: 'merge', targetId: a.id, photoIds: [next.id], allowPublic: true },
    true,
  )
  assert.equal(merged.statusCode, 200)
  assert.equal(library.album(a.id, false).note, '白天备注\n\n夜景备注')
  assert.equal(library.album(a.id, false).cover?.note, '星空')
  assert.equal(library.list(true, b.id).length, 0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('account protection also governs original files, private trash, restoration and purging', async (t) => {
  const { album, add, library, call, bytes, trash } = await environment(t)
  const a = album('原图和回收记录', true)
  const kept = add(a),
    removed = add(a)
  library.organize(a.id, { action: 'remove', photoIds: [removed.id], lastIds: [removed.id] }, true)
  const entry = trash.list(true)[0]
  const original = 'photos/' + kept.id + '/original?v=' + kept.version
  const discarded = 'trash/' + entry.entryId + '/original?v=' + removed.version
  const toggle = async (enabled: boolean) => {
    const result = await call(
      'account/protection',
      { enabled, password: account.password },
      false,
      'PUT',
    )
    assert.equal(result.statusCode, 200)
  }
  const hidden = async () => {
    assert.equal((await call(original)).statusCode, 404)
    assert.deepEqual((await call('trash')).json(), [])
    assert.equal((await call(discarded)).statusCode, 404)
    const body = { entryIds: [entry.entryId] }
    assert.equal((await call('trash/restore', body)).statusCode, 404)
    assert.equal((await call('trash/purge', { ...body, permanent: true })).statusCode, 404)
  }
  await hidden()
  await toggle(false)
  assert.deepEqual((await call(original)).rawPayload, bytes)
  assert.equal((await call('trash')).json()[0].entryId, entry.entryId)
  assert.deepEqual((await call(discarded)).rawPayload, bytes)
  await toggle(true)
  await hidden()
  await toggle(false)
  assert.equal((await call('trash/restore', { entryIds: [entry.entryId] })).json().restored, 1)
  assert.equal((await call('albums/' + a.id)).json().count, 2)
  await toggle(true)
  assert.equal((await call('photos/' + removed.id + '/original?v=' + removed.version)).statusCode, 404)
})
