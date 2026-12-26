import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import serve from '@fastify/static'
import { createReadStream, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { z } from 'zod'
import { MAX_FILE_BYTES, TYPES, NAME_LIMIT, type Photo } from '../shared/model.js'
import {
  Auth,
  COOKIE,
  lifetime,
  loginSchema,
  pinSchema,
  initialize,
  newPassword,
  accountChange,
  pinChange,
  protectionChange,
} from './auth.js'
import { config, type Config } from './config.js'
import { Library, openDatabase } from './db.js'
import { ApiError, missing } from './error.js'
import { Trash } from './trash.js'
import { upload } from './uploads.js'

const note = z.string().trim()
const noteOptions = { bodyLimit: 8 * 1024 * 1024 }
const albumName = z.string().trim().min(1).max(NAME_LIMIT)
const ids = z.array(z.uuid())
const photoIds = ids.min(1)
const allowPublic = z.boolean().optional()
const organize = z.union([
  z.strictObject({
    action: z.enum(['link', 'move', 'merge']),
    photoIds,
    targetId: z.uuid(),
    allowPublic,
  }),
  z.strictObject({
    action: z.literal('split'),
    photoIds,
    name: albumName,
    isPrivate: z.boolean().optional(),
    allowPublic,
  }),
  z.strictObject({ action: z.literal('privacy'), photoIds: ids, isPrivate: z.boolean(), allowPublic }),
  z.strictObject({ action: z.literal('remove'), photoIds, lastIds: ids.optional() }),
  z.strictObject({ action: z.literal('delete'), photoIds: ids, lastIds: ids }),
])
const albumEdit = z.union([
  z.strictObject({ note }),
  z.strictObject({ name: albumName }),
  z.strictObject({ coverId: z.uuid().nullable() }),
])
const existing = z.strictObject({
  groups: z.array(z.strictObject({ albumId: z.uuid(), photoIds })).min(1),
  allowPublic,
})
const login = loginSchema.extend({ newPassword: newPassword.optional() })
const newAlbum = z.strictObject({
  name: albumName,
  note,
  isPrivate: z.boolean(),
})
const photoEdit = z.union([
  z.strictObject({ note }),
  z.strictObject({ position: z.number().min(0).max(1) }),
])
const idOf = (req: FastifyRequest) => z.object({ id: z.uuid() }).parse(req.params).id
const albumPrivacy = z
  .enum(['0', '1'])
  .transform((value) => value === '1')
  .optional()
const expectedPrivacy = (req: FastifyRequest) => albumPrivacy.parse(req.headers['x-stack-album-private'])

export async function buildApp(options: Config = config(), web = true) {
  const app = Fastify({ bodyLimit: 16384, requestTimeout: 5 * 60_000 })
  const db = openDatabase(options.dbDir)
  const initial = await initialize(db)
  if (initial) console.log('stack 初始账号为 stack，首次登录后请立即更改密码。初始密码：' + initial)
  const library = new Library(db)
  const auth = new Auth(db)
  mkdirSync(options.photos, { recursive: true, mode: 0o700 })
  const trash = new Trash(db, options.photos)
  await trash.sweep()
  let cleaning: Promise<void> | undefined
  const cleanup = setInterval(
    () => {
      if (!cleaning)
        cleaning = trash
          .sweep()
          .catch(() => console.error('最近删除清理失败，将自动重试。'))
          .finally(() => {
            cleaning = undefined
          })
    },
    60 * 60 * 1000,
  )
  cleanup.unref()
  app.addHook('onClose', async () => {
    clearInterval(cleanup)
    await cleaning
    db.close()
  })
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
      )
      .header('Cache-Control', 'private, no-store')
    if (req.url.startsWith('/api/')) {
      const site = req.headers['sec-fetch-site']
      if (
        (site && site !== 'same-origin' && site !== 'none') ||
        (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-stack'] !== '1')
      ) {
        throw new ApiError(403, '请求来源无效')
      }
    }
  })
  app.setErrorHandler((err, req, reply) => {
    if (req.raw.aborted || reply.raw.destroyed) return
    if (err instanceof ApiError) {
      if (err.retryAfter) reply.header('Retry-After', err.retryAfter)
      return reply.code(err.statusCode).send({ error: err.message })
    }
    const code = err instanceof z.ZodError ? 400 : ((err as { statusCode?: number }).statusCode ?? 500)
    if (code >= 500)
      console.error('Server error:', (err as Error).name, (err as NodeJS.ErrnoException).code)
    return reply.code(code).send({
      error:
        code === 413
          ? req.isMultipart()
            ? '单张照片不能超过 64 MB'
            : '提交的内容过大，请分段保存'
          : code >= 500
            ? '服务器暂时无法处理，请重试'
            : '请求内容有误',
    })
  })
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: '未找到' }))
  await app.register(cookie)
  await app.register(multipart, {
    limits: { files: 1, fields: 0, parts: 2, fileSize: MAX_FILE_BYTES + 1 },
  })
  const unlocked = (req: FastifyRequest) => auth.access(req).unlocked

  app.get('/health', async () => ({ ok: true }))
  const cookieOptions = {
    httpOnly: true,
    path: '/',
    sameSite: 'strict' as const,
    secure: options.secure,
  }
  app.post('/api/login', async (req, reply) => {
    const input = login.parse(req.body)
    const result = await auth.login(input.username, input.password, input.newPassword)
    if (result.requiresPasswordChange) return result
    const { token, ...session } = result
    reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: lifetime })
    return session
  })
  app.post('/api/session/renew', async (req, reply) => {
    const result = auth.renew(req)
    reply.setCookie(COOKIE, req.cookies[COOKIE]!, {
      ...cookieOptions,
      maxAge: Math.ceil((result.expiresAt - Date.now()) / 1000),
    })
    return result
  })
  app.patch('/api/account', async (req) => auth.changeAccount(req, accountChange.parse(req.body)))
  // Send only account revisions and changed album IDs. Each page checks its own access.
  const listeners = new Map<PassThrough, FastifyRequest>()
  function publishPrivacy(event?: string) {
    for (const [stream, request] of listeners) {
      try {
        const { privacyRevision } = auth.access(request)
        stream.write(event ?? 'data: ' + privacyRevision + '\n\n')
      } catch {
        stream.end()
        listeners.delete(stream)
      }
    }
  }
  const heartbeat = setInterval(() => publishPrivacy(': keepalive\n\n'), 25_000)
  heartbeat.unref()
  app.addHook('preClose', async () => {
    clearInterval(heartbeat)
    for (const stream of listeners.keys()) stream.end()
    listeners.clear()
  })
  app.get('/api/account/events', async (req, reply) => {
    const { privacyRevision } = auth.access(req)
    const stream = new PassThrough()
    listeners.set(stream, req)
    reply.raw.once('close', () => {
      listeners.delete(stream)
      stream.destroy()
    })
    stream.write('data: ' + privacyRevision + '\n\n')
    return reply.header('X-Accel-Buffering', 'no').type('text/event-stream').send(stream)
  })
  app.put('/api/account/pin', async (req) => {
    const profile = await auth.changePin(req, pinChange.parse(req.body))
    publishPrivacy()
    return profile
  })
  app.put('/api/account/protection', async (req) => {
    const session = await auth.changeProtection(req, protectionChange.parse(req.body))
    publishPrivacy()
    return session
  })
  app.get('/api/session', async (req) => (req.cookies[COOKIE] ? auth.session(req) : null))
  app.post('/api/logout', async (req, reply) => {
    auth.logout(req)
    reply.clearCookie(COOKIE, { path: '/', secure: options.secure, sameSite: 'strict', httpOnly: true })
    return { ok: true }
  })
  app.post('/api/unlock', async (req) =>
    auth.unlock(req, z.strictObject({ pin: pinSchema }).parse(req.body).pin),
  )
  app.post('/api/lock', async (req) => {
    auth.lock(req)
    return { ok: true }
  })

  app.get('/api/albums', async (req) => {
    const { summary } = z.object({ summary: z.literal('1').optional() }).parse(req.query)
    return summary ? library.summary(unlocked(req)) : library.list(unlocked(req))
  })
  app.post('/api/albums', noteOptions, async (req) =>
    library.create(newAlbum.parse(req.body), unlocked(req)),
  )
  app.get('/api/albums/:id', async (req) => library.view(idOf(req), unlocked(req)))
  app.patch('/api/albums/:id', noteOptions, async (req) =>
    library.update(idOf(req), albumEdit.parse(req.body), unlocked(req), expectedPrivacy(req)),
  )
  app.put('/api/albums/order', noteOptions, async (req) =>
    library.orderAlbums(z.strictObject({ albumIds: ids }).parse(req.body).albumIds, unlocked(req)),
  )
  app.put('/api/albums/:id/order', noteOptions, async (req) =>
    library.orderPhotos(
      idOf(req),
      z.strictObject({ photoIds: ids }).parse(req.body).photoIds,
      unlocked(req),
    ),
  )
  app.post('/api/albums/:id/existing', noteOptions, async (req) => {
    const input = existing.parse(req.body)
    return library.addExisting(idOf(req), input.groups, unlocked(req), input.allowPublic)
  })
  app.post('/api/albums/:id/removal', noteOptions, async (req) => {
    const input = z.strictObject({ photoIds: ids, whole: z.boolean() }).parse(req.body)
    return library.removalPlan(idOf(req), input.photoIds, input.whole, unlocked(req))
  })
  app.post('/api/albums/:id/organize', noteOptions, async (req) => {
    const id = idOf(req)
    const input = organize.parse(req.body)
    const result = library.organize(id, input, unlocked(req))
    if (input.action === 'privacy') publishPrivacy('event: album-privacy\ndata: ' + id + '\n\n')
    return result
  })
  app.patch('/api/photos/:id', noteOptions, async (req) =>
    library.edit(
      idOf(req),
      photoEdit.parse(req.body),
      unlocked(req),
      z.strictObject({ albumId: z.uuid().optional() }).parse(req.query).albumId,
      expectedPrivacy(req),
    ),
  )
  app.post('/api/albums/:id/photos', async (req) => {
    const uploadId = z.uuid().parse(req.headers['x-upload-id'])
    const album = library.album(idOf(req), unlocked(req), expectedPrivacy(req))
    return upload(req, library, options.photos, album, uploadId, () => unlocked(req))
  })
  app.get('/api/trash', async (req) => trash.list(unlocked(req)))
  app.post('/api/trash/restore', noteOptions, async (req) => {
    const { entryIds, targetId } = z
      .strictObject({ entryIds: photoIds, targetId: z.uuid().optional() })
      .parse(req.body)
    return trash.restore(entryIds, unlocked(req), targetId)
  })
  app.post('/api/trash/purge', noteOptions, async (req) => {
    const { entryIds } = z
      .strictObject({ entryIds: photoIds, permanent: z.literal(true) })
      .parse(req.body)
    return trash.purge(entryIds, unlocked(req))
  })
  function original(req: FastifyRequest, reply: FastifyReply, photo: Photo) {
    const { v } = z.strictObject({ v: z.uuid() }).parse(req.query)
    if (v !== photo.version) missing()
    return reply
      .type(TYPES[photo.format])
      .header('Content-Length', photo.bytes)
      .send(createReadStream(join(options.photos, photo.id)))
  }
  app.get('/api/photos/:id/original', async (req, reply) =>
    original(req, reply, library.photo(idOf(req), unlocked(req))),
  )
  app.get('/api/trash/:id/original', async (req, reply) =>
    original(req, reply, trash.item(idOf(req), unlocked(req))),
  )
  if (web) {
    await app.register(serve, {
      root: resolve('dist/client'),
      cacheControl: false,
      etag: false,
      lastModified: false,
    })
    for (const path of ['/settings', '/album/:albumId', '/album/:albumId/photo/:photoId'])
      app.get(path, (_, reply) => reply.sendFile('index.html'))
  }
  return app
}
