import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialize } from '../server/auth.js'
import { buildApp } from '../server/app.js'
import { config } from '../server/config.js'
import { openDatabase } from '../server/db.js'
import { SESSION_MS, RENEW_INTERVAL } from '../shared/model.js'

test('one-use bootstrap, profile changes, independent sessions and sliding expiration', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'stack-account-'))
  const options = { ...config(), secure: false, dbDir: dir, photos: join(dir, 'photos') }
  const db = openDatabase(dir)
  const initial = await initialize(db)
  assert.ok(initial)
  assert.equal(await initialize(db), undefined)
  const app = await buildApp(options, false)
  t.after(async () => {
    await app.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const request = (
    url: string,
    method: 'GET' | 'PATCH' | 'PUT' | 'POST',
    payload?: Record<string, string>,
    cookie = '',
    token = '',
  ) =>
    app.inject({
      url: '/api/' + url,
      method,
      headers: { 'x-stack': '1', cookie, ...(token ? { 'x-stack-grant': token } : {}) },
      payload,
    })
  const login = (password: string, newPassword?: string, username = 'stack') =>
    request('login', 'POST', { username, password, ...(newPassword ? { newPassword } : {}) })
  const first = await login(initial)
  assert.deepEqual(first.json(), { requiresPasswordChange: true })
  assert.equal(first.cookies.length, 0)
  assert.equal((await request('albums', 'GET')).statusCode, 401)
  assert.equal((await login(initial, '1234567')).statusCode, 400)
  assert.equal((await login(initial, initial)).statusCode, 400)
  const password = randomUUID().slice(0, 8)
  const activated = await login(initial, password)
  assert.equal(activated.statusCode, 200)
  const cookie = 'stack_session=' + activated.cookies[0].value
  assert.equal(activated.json().hasPin, false)
  assert.equal((await login(initial)).statusCode, 400)
  const other = 'stack_session=' + (await login(password)).cookies[0].value
  const pin = (pin: string, token = '') =>
    request('account/pin', 'PUT', { password, pin }, cookie, token)
  assert.equal((await pin('123')).statusCode, 400)
  assert.equal((await pin('0123')).statusCode, 200)
  assert.equal((await pin('4567')).statusCode, 403)
  const unlock = (pin: string) => request('unlock', 'POST', { pin }, cookie)
  const grant = (await unlock('0123')).json()
  const renew = () => request('session/renew', 'POST', undefined, cookie, grant.token)
  assert.equal((await renew()).json().expiresAt, activated.json().expiresAt)
  const digest = createHash('sha256').update(activated.cookies[0].value).digest('hex')
  const expire = (ts: number) =>
    db.prepare('UPDATE sessions SET expiresAt=? WHERE digest=?').run(ts, digest)
  const prior = Date.now() + SESSION_MS - RENEW_INTERVAL - 1000
  expire(prior)
  assert.equal((await request('session', 'GET', undefined, cookie)).json().expiresAt, prior)
  const renewed = await renew()
  assert.equal(renewed.statusCode, 200)
  assert.ok(renewed.json().expiresAt > prior + RENEW_INTERVAL)
  assert.equal(renewed.cookies[0].maxAge, SESSION_MS / 1000)
  assert.equal((await renew()).json().expiresAt, renewed.json().expiresAt)
  assert.equal((await pin('4567', grant.token)).statusCode, 200)
  assert.equal((await request('albums', 'GET', undefined, cookie, grant.token)).statusCode, 403)
  assert.equal((await unlock('0123')).statusCode, 400)
  assert.equal((await unlock('4567')).json().key, grant.key)
  const change = (payload: Record<string, string>) => request('account', 'PATCH', payload, cookie)
  assert.equal((await change({ password: 'incorrect', username: 'new' })).statusCode, 400)
  assert.equal((await change({ password, newPassword: '1234567' })).statusCode, 400)
  assert.equal((await change({ password, newPassword: password })).statusCode, 400)
  const replacement = randomUUID()
  assert.equal((await change({ password, newPassword: replacement })).statusCode, 200)
  assert.equal((await request('albums', 'GET', undefined, other)).statusCode, 401)
  assert.equal((await change({ password: replacement, username: 'new' })).json().username, 'new')
  assert.equal((await login(password)).statusCode, 400)
  const signedIn = await login(replacement, undefined, 'new')
  assert.equal(signedIn.json().key, activated.json().key)
  const second = 'stack_session=' + signedIn.cookies[0].value
  const combined = { password: replacement, username: 'both', newPassword: randomUUID() }
  const invalidChanges: Record<string, string>[] = [
    { password: replacement },
    { password: replacement, username: ' new ' },
    { ...combined, username: '  ' },
    { ...combined, username: 'x'.repeat(65) },
    { ...combined, newPassword: '1234567' },
    { ...combined, newPassword: replacement },
    { ...combined, pin: '1234' },
    { ...combined, password: 'incorrect' },
  ]
  for (const invalid of invalidChanges) assert.equal((await change(invalid)).statusCode, 400)
  assert.equal((await request('session', 'GET', undefined, second)).json().username, 'new')
  assert.equal((await change(combined)).json().username, 'both')
  assert.equal((await request('albums', 'GET', undefined, second)).statusCode, 401)
  assert.equal((await request('session', 'GET', undefined, cookie)).json().username, 'both')
  assert.equal((await login(replacement, undefined, 'both')).statusCode, 400)
  assert.equal((await login(combined.newPassword, undefined, 'new')).statusCode, 400)
  const updated = await login(combined.newPassword, undefined, combined.username)
  assert.equal(updated.json().key, activated.json().key)
  assert.equal(updated.json().hasPin, true)
  expire(Date.now() - 1)
  assert.equal((await request('session/renew', 'POST', undefined, cookie)).statusCode, 401)
})
