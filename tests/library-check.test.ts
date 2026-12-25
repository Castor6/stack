import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checkLibrary } from '../server/library-check.js'
import { openDatabase } from '../server/store.js'
import { configure } from '../server/auth.js'
import { account } from './support.js'

test('production startup refuses an uninitialized or incomplete library before migration', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'stack-guard-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const options = { dbDir: join(dir, 'db'), photos: join(dir, 'photos') }
  mkdirSync(options.photos)
  assert.throws(() => checkLibrary(options))
  assert.equal(existsSync(options.dbDir), false)
  const db = openDatabase(options.dbDir)
  try {
    assert.throws(() => checkLibrary(options), /Uninitialized/)
    await configure(db, account)
    checkLibrary(options)
    db.exec("INSERT INTO photos VALUES('image','v','a.png','PNG',1,1,3,0,'upload')")
    assert.throws(() => checkLibrary(options))
    const file = join(options.photos, 'image')
    writeFileSync(file, 'x')
    assert.throws(() => checkLibrary(options), /Invalid original/)
    writeFileSync(file, 'abc')
    checkLibrary(options)
  } finally {
    db.close()
  }
})
