import { resolve } from 'node:path'

export function config() {
  return {
    dbDir: resolve(process.env.STACK_DB_DIR || '.data/db'),
    photos: resolve(process.env.STACK_PHOTO_DIR || '.data/photos'),
    secure: process.env.STACK_SECURE_COOKIE !== 'false' && process.env.NODE_ENV === 'production',
    host: process.env.STACK_HOST || '127.0.0.1',
    port: Number(process.env.PORT ?? 3210),
  }
}
export type Config = ReturnType<typeof config>
