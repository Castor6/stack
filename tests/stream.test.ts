import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { account, setup, fixture } from './support.js'

async function until(fn: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return
    await pause(35)
  }
  assert.ok(fn(), 'Expected upload files to reach requested state')
}

test('a private upload cannot complete after revocation or leave a partial file', async (t) => {
  const { app, options, url, cleanup } = await setup()
  t.after(async () => {
    await app.close()
    cleanup()
  })
  let cookie = '',
    grant = ''
  async function call(path: string, body?: unknown) {
    const res = await fetch(url + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie,
        'X-Stack': '1',
        ...(grant ? { 'X-Stack-Grant': grant } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: JSON.stringify(body),
    })
    assert.equal(res.status, 200)
    if (path === 'login') cookie = res.headers.get('set-cookie')!.split(';')[0]
    return res.json()
  }
  await call('login', { username: account.username, password: account.password })
  await call('albums', { name: '普通', note: '', isPrivate: false })
  grant = (await call('unlock', { pin: account.pin })).token
  const hidden = await call('albums', { name: '私密', note: '', isPrivate: true })
  const bytes = await fixture('png')
  const files = () => readdirSync(options.photos)
  function begin() {
    const stream = request(url + '/api/albums/' + hidden.id + '/photos', {
      method: 'POST',
      headers: {
        cookie,
        'X-Stack': '1',
        'X-Stack-Grant': grant,
        'X-Upload-Id': randomUUID(),
        'Content-Type': 'multipart/form-data; boundary=boundary123',
      },
    })
    stream.write(
      '--boundary123\r\nContent-Disposition: form-data; name="photo"; filename="photo.png"\r\nContent-Type: image/png\r\n\r\n',
    )
    stream.write(bytes.subarray(0, bytes.length - 16))
    return stream
  }
  const stream = begin()
  await until(() => files().some((f) => f.endsWith('.part')))
  await call('lock', {})
  grant = ''
  const status = new Promise<number | undefined>((resolve, reject) => {
    stream.once('response', (res) => {
      res.resume()
      resolve(res.statusCode)
    })
    stream.on('error', reject)
  })
  stream.write(bytes.subarray(-16))
  stream.end('\r\n--boundary123--\r\n')
  assert.equal(await status, 403)
  assert.deepEqual(files(), [])
  assert.equal((await call('albums'))[0].count, 0)
  grant = (await call('unlock', { pin: account.pin })).token
  assert.equal((await call('albums/' + hidden.id)).count, 0)
  const canceled = begin()
  canceled.on('error', () => {})
  await until(() => files().length === 1)
  canceled.destroy()
  await until(() => files().length === 0)
  assert.equal((await call('albums/' + hidden.id)).count, 0)
})
