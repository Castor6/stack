import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Config } from './config.js'

// Only the explicit setup command may create a production library.
export function checkLibrary({ dbDir, photos }: Pick<Config, 'dbDir' | 'photos'>) {
  const file = join(dbDir, 'stack.sqlite')
  if (!lstatSync(file).isFile() || !lstatSync(photos).isDirectory())
    throw new Error('Missing library mounts')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    if (!db.prepare('SELECT 1 FROM owner WHERE id=1').get()) throw new Error('Uninitialized library')
    for (const row of db.prepare('SELECT id, bytes FROM photos').iterate()) {
      const id = String(row.id)
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid original identifier')
      const stat = lstatSync(join(photos, id))
      if (!stat.isFile() || stat.size !== row.bytes) throw new Error('Invalid original file')
    }
  } finally {
    db.close()
  }
}
