import { test } from 'node:test'
import assert from 'node:assert/strict'
import { configure } from '../server/auth.js'
import { openDatabase } from '../server/db.js'
import { account, setup } from './support.js'

test('initialization requires an explicit reset, rotates cache keys and preserves the library', async (t) => {
  const { app, options, cleanup } = await setup()
  const owner = openDatabase(options.dbDir)
  t.after(async () => {
    owner.close()
    await app.close()
    cleanup()
  })
  const replacement = { username: 'renamed', password: 'second-test-password', pin: '0051' }
  await assert.rejects(configure(owner, replacement), /--reset/)
  const login = async (credentials: typeof account) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { 'x-stack': '1' },
      payload: { username: credentials.username, password: credentials.password },
    })
    assert.equal(response.statusCode, 200)
    return { key: response.json().key, cookie: response.headers['set-cookie']!.toString().split(';')[0] }
  }
  const unlock = async (cookie: string, pin: string) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/unlock',
      headers: { cookie, 'x-stack': '1' },
      payload: { pin },
    })
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const first = await login(account)
  const grant = await unlock(first.cookie, account.pin)
  const album = await app.inject({
    method: 'POST',
    url: '/api/albums',
    headers: { cookie: first.cookie, 'x-stack': '1', 'x-stack-grant': grant.token },
    payload: { name: '日出', note: '初夏', isPrivate: true },
  })
  assert.equal(album.statusCode, 200)
  owner.prepare('UPDATE owner SET protection=0').run()
  await configure(owner, replacement, true)
  assert.equal(owner.prepare('SELECT protection FROM owner').get()?.protection, 1)
  const denied = await app.inject({
    url: '/api/albums',
    headers: { cookie: first.cookie, 'x-stack-grant': grant.token },
  })
  assert.equal(denied.statusCode, 401)
  const second = await login(replacement)
  assert.notEqual(first.key, second.key)
  const newGrant = await unlock(second.cookie, replacement.pin)
  assert.notEqual(grant.key, newGrant.key)
  const locked = await app.inject({ url: '/api/albums', headers: { cookie: second.cookie } })
  assert.deepEqual(locked.json(), [])
  const visible = await app.inject({
    url: '/api/albums',
    headers: { cookie: second.cookie, 'x-stack-grant': newGrant.token },
  })
  assert.deepEqual(visible.json(), [album.json()])
})
