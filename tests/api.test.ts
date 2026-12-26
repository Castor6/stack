import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { buildApp } from '../server/app.js'
import { setup, fixture, account } from './support.js'

test('owner, per-page grants, originals, edits and restart', async (t) => {
  const { app, url, options, cleanup } = await setup()
  let server = app
  t.after(async () => {
    await server.close()
    cleanup()
  })
  let base = url
  const login = async () => {
    const response = await fetch(base + '/api/login', {
      method: 'POST',
      headers: { 'X-Stack': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: account.password }),
    })
    assert.equal(response.status, 200)
    const cookie = response.headers.get('set-cookie')!
    assert.match(cookie, /HttpOnly/i)
    assert.match(cookie, /SameSite=Strict/i)
    return cookie.split(';')[0]
  }
  const [session, other] = await Promise.all([login(), login()])
  assert.notEqual(session, other)
  async function request(
    path: string,
    body?: unknown,
    token = '',
    cookie = session,
    method = body ? 'POST' : 'GET',
    uploadId = randomUUID(),
    expectedPrivate?: string,
  ) {
    const headers = new Headers({ 'X-Stack': '1', cookie })
    if (token) headers.set('X-Stack-Grant', token)
    if (expectedPrivate !== undefined) headers.set('X-Stack-Album-Private', expectedPrivate)
    if (body instanceof FormData) headers.set('X-Upload-Id', uploadId)
    else if (body) headers.set('Content-Type', 'application/json')
    const res = await fetch(base + '/api/' + path, {
      method,
      headers,
      body: body instanceof FormData ? body : JSON.stringify(body),
    })
    assert.match(res.headers.get('cache-control')!, /no-store/)
    return res
  }
  const ok = async (res: Promise<Response>) => {
    const response = await res
    const data = await response.json()
    assert.equal(response.status, 200, JSON.stringify(data))
    return data
  }
  const code = async (res: Promise<Response>, expected: number) =>
    assert.equal((await res).status, expected)
  const privateInfo = { name: '隐藏相册', note: '隐藏备注', isPrivate: true }
  const normalInfo = { name: '日常', note: '冬日', isPrivate: false }
  await code(request('albums', undefined, '', ''), 401)
  await code(request('albums', privateInfo), 404)
  await code(request('albums', { ...normalInfo, name: '  ' }), 400)
  await code(
    fetch(base + '/api/albums', {
      method: 'POST',
      headers: { cookie: session, 'Content-Type': 'application/json' },
      body: JSON.stringify(normalInfo),
    }),
    403,
  )
  await code(request('unlock', { pin: '0000' }), 400)
  const publicKey = (await ok(request('session'))).key
  const grant = await ok(request('unlock', { pin: account.pin }))
  assert.notEqual(grant.key, publicKey)
  const token = grant.token
  const normal = await ok(request('albums', normalInfo, token))
  const hidden = await ok(request('albums', privateInfo, token))
  assert.deepEqual(
    (await ok(request('albums'))).map((a: { id: string }) => a.id),
    [normal.id],
  )
  await code(request('albums', undefined, token, other), 403)
  await code(request('albums/' + hidden.id), 404)
  await code(request('albums/' + hidden.id, { note: 'test' }, '', session, 'PATCH'), 404)

  const form = (bytes: Buffer, name: string) => {
    const body = new FormData()
    body.set('photo', new Blob([Uint8Array.from(bytes)], { type: 'image/jpeg' }), name)
    return body
  }
  const upload = 'albums/' + hidden.id + '/photos'
  const bytes = await fixture('jpeg', 800, 500, 6)
  await code(request(upload, form(bytes, 'blocked.jpg')), 404)
  await code(request(upload, form(Buffer.from('not-an-image'), 'broken.jpg'), token), 415)
  const pngSource = await fixture('png')
  const animation = Buffer.from('000000086163544c000000020000000000000000', 'hex')
  animation.writeUInt32BE(crc32(animation.subarray(4, 16)), 16)
  const apng = Buffer.concat([pngSource.subarray(0, 33), animation, pngSource.subarray(33)])
  await code(request(upload, form(apng, 'animated.png'), token), 415)
  const id = randomUUID()
  const photo = await ok(request(upload, form(bytes, '日光.jpg'), token, session, 'POST', id))
  const retried = await ok(request(upload, form(bytes, '日光.jpg'), token, session, 'POST', id))
  assert.deepEqual(photo, retried)
  assert.equal(photo.name, '日光.jpg')
  assert.deepEqual([photo.width, photo.height, photo.isPrivate], [500, 800, true])
  const endpoint = 'photos/' + photo.id
  const original = endpoint + '/original?v=' + photo.version
  await code(request(original), 404)
  await code(request(original, undefined, '', ''), 401)
  await code(request(endpoint + '/original?v=' + randomUUID(), undefined, token), 404)
  await code(request(endpoint, { position: 0 }, '', session, 'PATCH'), 404)
  await code(request(endpoint, { position: 1.1 }, token, session, 'PATCH'), 400)
  await code(request(endpoint, { note: 'secret' }, '', session, 'PATCH'), 404)
  await code(request(endpoint, { note: 'secret', albumId: normal.id }, token, session, 'PATCH'), 400)
  await ok(request(endpoint, { note: '照片文字' }, token, session, 'PATCH'))
  const edit = await ok(request(endpoint, { position: 0.125 }, token, session, 'PATCH'))
  assert.equal(edit.version, photo.version)
  assert.deepEqual(readdirSync(options.photos), [photo.id])
  assert.deepEqual(readFileSync(join(options.photos, photo.id)), bytes)
  const target = 'albums/' + normal.id + '/photos'
  const png = await ok(request(target, form(await fixture('png'), 'not-a-jpeg.jpg'), token))
  assert.equal(png.isPrivate, false)
  assert.equal(png.format, 'PNG')
  const guarded = (path: string, data: object, scope: string, grant = token) =>
    request(path, data, grant, session, data instanceof FormData ? 'POST' : 'PATCH', randomUUID(), scope)
  const albumPath = 'albums/' + normal.id
  const photoPath = 'photos/' + png.id + '?albumId=' + normal.id
  const note = { note: '仅限私密相册' }
  await code(guarded(albumPath, note, 'true'), 400)
  await code(guarded('albums/' + hidden.id, note, '0', ''), 404)
  await code(guarded(endpoint, note, '0', ''), 404)
  await code(guarded(upload, form(bytes, 'hidden.jpg'), '0', ''), 404)
  await code(guarded(albumPath, note, '1'), 409)
  await code(guarded(photoPath, note, '1'), 409)
  await code(guarded(target, form(bytes, 'stale.jpg'), '1'), 409)
  const unchanged = await ok(request(albumPath))
  assert.equal(unchanged.note, normalInfo.note)
  assert.equal(unchanged.photos[0].note, '')
  assert.equal(unchanged.count, 1)
  await ok(guarded(photoPath, { note: '普通备注' }, '0'))
  await ok(guarded('albums/' + hidden.id, { note: privateInfo.note }, '1'))
  await ok(request(target, form(await fixture('webp'), 'photo.webp')))
  assert.equal((await ok(request('albums')))[0].count, 2)
  await ok(request('lock', undefined, token, session, 'POST'))
  await code(request(original, undefined, token), 403)

  await app.close()
  server = await buildApp(options, false)
  base = await server.listen({ host: '127.0.0.1', port: 0 })
  assert.equal((await ok(request('session'))).key, publicKey)
  assert.equal((await ok(request('albums'))).length, 1)
  const again = await ok(request('unlock', { pin: account.pin }))
  assert.equal(again.key, grant.key)
  const restored = await ok(request('albums/' + hidden.id, undefined, again.token))
  assert.equal(restored.note, privateInfo.note)
  assert.equal(restored.isPrivate, true)
  assert.equal(restored.photos[0].note, '照片文字')
  assert.equal(restored.cover.position, 0.125)
  assert.deepEqual(
    Buffer.from(await (await request(original, undefined, again.token)).arrayBuffer()),
    bytes,
  )
  await ok(request('logout', undefined, again.token, session, 'POST'))
  await code(request(original, undefined, again.token), 401)
  for (let i = 0; i < 3; i++) await code(request('unlock', { pin: '0001' }, '', other), 400)
  await code(request('unlock', { pin: account.pin }, '', other), 429)
  await code(request('albums', undefined, '', other), 200)
})
