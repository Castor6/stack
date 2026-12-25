import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { account, setup } from './support.js'
import { buildApp } from '../server/app.js'
import { openDatabase } from '../server/db.js'

test('protection is account-wide, persists, and invalidates every previous grant', async (t) => {
  const env = await setup()
  let app = env.app
  t.after(async () => {
    await app.close()
    env.cleanup()
  })
  const call = (path: string, cookie = '', payload?: unknown, token = '') =>
    app.inject({
      url: '/api/' + path,
      method: payload === undefined ? 'GET' : path === 'account/protection' ? 'PUT' : 'POST',
      headers: { cookie, 'x-stack': '1', ...(token ? { 'x-stack-grant': token } : {}) },
      payload: payload as Record<string, unknown> | undefined,
    })
  const { username, password, pin } = account
  const login = async () => {
    const res = await call('login', '', { username, password })
    assert.equal(res.statusCode, 200)
    return 'stack_session=' + res.cookies[0].value
  }
  const first = await login(),
    second = await login()
  const unlock = async (cookie: string) => (await call('unlock', cookie, { pin })).json()
  const original = await unlock(first),
    other = await unlock(second)
  const protection = (enabled: boolean, pass = password) =>
    call('account/protection', first, { enabled, password: pass })
  const initial = (await call('session', first)).json()
  assert.equal(initial.protection, true)
  assert.ok(!initial.privateKey)
  const create = { name: '私密测试', note: '独立备注', isPrivate: true }
  const album = (await call('albums', first, create, original.token)).json()
  const path = 'albums/' + album.id
  assert.equal((await call(path, second)).statusCode, 404)
  assert.equal((await call('account/events')).statusCode, 401)
  assert.equal((await call('account/protection', '', { enabled: false, password })).statusCode, 401)
  assert.equal((await protection(false, randomUUID())).statusCode, 400)
  assert.equal((await call(path, second)).statusCode, 404)
  const disabled = await protection(false)
  assert.equal(disabled.statusCode, 200)
  assert.equal(disabled.json().protection, false)
  assert.equal(disabled.json().privateKey, original.key)
  assert.equal((await call(path, second, undefined, other.token)).statusCode, 403)
  assert.equal((await call(path, first, undefined, original.token)).statusCode, 403)
  assert.equal((await call('session', second)).json().privateKey, original.key)
  assert.equal((await call(path, second)).json().note, create.note)
  assert.equal((await call(path)).statusCode, 401)
  assert.equal((await call('albums', second, create)).json().isPrivate, true)
  assert.equal((await call('unlock', first, { pin })).statusCode, 409)
  await app.close()
  app = await buildApp(env.options, false)
  assert.equal((await call('session', second)).json().protection, false)
  assert.equal((await call(path, second)).statusCode, 200)
  assert.equal(
    (await call('account/protection', second, { enabled: true, password, pin: '9999' })).statusCode,
    400,
  )
  const enabled = await protection(true)
  assert.equal(enabled.statusCode, 200)
  assert.equal(enabled.json().protection, true)
  assert.ok(!enabled.json().privateKey)
  assert.equal((await call(path, second)).statusCode, 404)
  assert.equal((await call('albums', second, create)).statusCode, 404)
  assert.equal((await call(path, first, undefined, original.token)).statusCode, 403)
  assert.equal(
    (await call(path, second, undefined, (await unlock(second)).token)).json().isPrivate,
    true,
  )
})

test('enabling protection without a PIN sets one atomically', async (t) => {
  const env = await setup()
  t.after(async () => {
    await env.app.close()
    env.cleanup()
  })
  const db = openDatabase(env.options.dbDir)
  db.prepare("UPDATE owner SET pin=''").run()
  db.close()
  const { username, password } = account
  const headers = { 'x-stack': '1' }
  const login = await env.app.inject({
    url: '/api/login',
    method: 'POST',
    headers,
    payload: { username, password },
  })
  const set = (enabled: boolean, pin?: string) =>
    env.app.inject({
      url: '/api/account/protection',
      method: 'PUT',
      headers: { ...headers, cookie: 'stack_session=' + login.cookies[0].value },
      payload: { password, enabled, pin },
    })
  assert.equal((await set(false)).statusCode, 200)
  assert.equal((await set(true)).statusCode, 400)
  assert.equal((await set(true, 'abc')).statusCode, 400)
  const enabled = await set(true, '0002')
  assert.equal(enabled.statusCode, 200)
  assert.equal(enabled.json().hasPin, true)
  assert.equal(enabled.json().protection, true)
})
