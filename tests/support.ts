import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { configure } from '../server/auth.js'
import { openDatabase } from '../server/db.js'
import { buildApp } from '../server/app.js'
import { config } from '../server/config.js'

// These credentials only exist in isolated, temporary test databases.
export const account = { username: 'test-owner', password: 'temporary-test-password', pin: '0246' }
export async function setup(web = false, port = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'stack-test-'))
  const options = {
    ...config(),
    host: '127.0.0.1',
    port,
    secure: false,
    dbDir: join(dir, 'db'),
    photos: join(dir, 'photos'),
  }
  const db = openDatabase(options.dbDir)
  await configure(db, account)
  db.close()
  const app = await buildApp(options, web)
  const url = await app.listen({ host: options.host, port })
  return {
    app,
    options,
    url,
    cleanup() {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function fixture(
  format: 'jpeg' | 'png' | 'webp' = 'jpeg',
  w = 800,
  h = 500,
  orientation = 1,
) {
  const graphic = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#86a9bf"/>
    <rect width="22%" height="100%" fill="#c65230"/>
    <rect x="78%" width="22%" height="100%" fill="#344a3a"/>
    <circle cx="50%" cy="18%" r="50" fill="#ffdf98"/></svg>`)
  return sharp(graphic).withMetadata({ orientation }).toFormat(format).toBuffer()
}
