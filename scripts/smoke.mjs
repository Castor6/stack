import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
assert.ok(process.env.STACK_PASSWORD)
const base = 'http://127.0.0.1:' + process.env.STACK_PORT
let cookie = ''
async function request(path, options = {}) {
  const r = await fetch(base + path, {
    ...options,
    headers: { 'X-Stack': '1', cookie, ...options.headers },
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  })
  assert.equal(r.status, 200, path + ' returned ' + r.status)
  return r
}
const post = (path, data) =>
  request(path, {
    method: 'POST',
    body: JSON.stringify(data),
    headers: { 'Content-Type': 'application/json' },
  })
assert.deepEqual(await (await request('/health')).json(), { ok: true })
assert.match(await (await request('/')).text(), /id="app"/)
assert.equal((await fetch(base + '/api/albums', { redirect: 'error' })).status, 401)
const login = await post('/api/login', { username: 'ci-owner', password: process.env.STACK_PASSWORD })
const header = login.headers.get('set-cookie') || ''
for (const key of ['Secure', 'HttpOnly', 'SameSite=Strict']) {
  assert.ok(header.split('; ').includes(key), 'Missing cookie attribute ' + key)
}
cookie = header.split(';')[0]
const png = new Blob([await readFile('client/public/stack-192.png')], { type: 'image/png' })
if (process.argv[2] === 'create') {
  const album = await (await post('/api/albums', { name: 'CI', note: 'test', isPrivate: false })).json()
  const body = new FormData()
  body.set('photo', png, 'fixture.png')
  await request('/api/albums/' + album.id + '/photos', {
    method: 'POST',
    body,
    headers: { 'X-Upload-Id': crypto.randomUUID() },
  })
}
const albums = await (await request('/api/albums')).json()
assert.equal(albums.length, 1)
assert.equal(albums[0].note, 'test')
const { id, version } = albums[0].cover
const file = await request('/api/photos/' + id + '/original?v=' + version)
assert.ok(file.headers.get('cache-control')?.includes('no-store'))
assert.ok(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(await png.arrayBuffer())))
