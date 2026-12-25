import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { MIN_PASSWORD, RENEW_INTERVAL, SESSION_MS, type Profile } from '../shared/model.js'
import { transaction } from './db.js'
import { ApiError } from './error.js'

const random = () => randomBytes(32).toString('base64url')
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const lifetime = SESSION_MS / 1000
export const COOKIE = 'stack_session'
export const pinSchema = z.string().regex(/^[0-9]{4}$/)
export const loginSchema = z.strictObject({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
})
export const newPassword = z.string().min(MIN_PASSWORD).max(256)
export const setupSchema = loginSchema.extend({ password: newPassword, pin: pinSchema })
export const accountChange = z
  .strictObject({
    password: loginSchema.shape.password,
    username: loginSchema.shape.username.optional(),
    newPassword: newPassword.optional(),
  })
  .refine((change) => change.username !== undefined || change.newPassword !== undefined)
export const pinChange = z.strictObject({ password: loginSchema.shape.password, pin: pinSchema })

export const protectionChange = z.strictObject({
  password: loginSchema.shape.password,
  enabled: z.boolean(),
  pin: pinSchema.optional(),
})

function derive(value: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(value, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  )
}
async function hash(value: string) {
  const salt = random()
  return salt + '.' + (await derive(value, salt)).toString('base64')
}
async function matches(value: string, record: string) {
  const [salt, key] = record.split('.')
  return timingSafeEqual(await derive(value, salt), Buffer.from(key, 'base64'))
}

export async function configure(
  db: DatabaseSync,
  credentials: z.infer<typeof setupSchema>,
  replace = false,
) {
  const { username, password, pin } = setupSchema.parse(credentials)
  await writeOwner(db, username, password, pin, replace)
}

async function writeOwner(
  db: DatabaseSync,
  username: string,
  password: string,
  pin: string | null,
  replace: boolean,
) {
  const passwordHash = await hash(password)
  const pinHash = pin ? await hash(pin) : ''
  return transaction(db, () => {
    if (!replace && db.prepare('SELECT id FROM owner').get())
      throw new Error('已有账号。如需重设，请明确使用 --reset。')
    db.prepare(
      `INSERT INTO owner(id,username,password,pin,normalKey,privateKey,initial) VALUES(1,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET username=excluded.username,password=excluded.password,pin=excluded.pin,
        normalKey=excluded.normalKey,privateKey=excluded.privateKey,initial=excluded.initial,
        protection=1,privacyRevision=owner.privacyRevision+1`,
    ).run(
      username,
      passwordHash,
      pinHash,
      randomBytes(32).toString('base64'),
      randomBytes(32).toString('base64'),
      pin ? 0 : 1,
    )
    db.exec('DELETE FROM sessions; DELETE FROM attempts')
  })
}

export async function initialize(db: DatabaseSync) {
  if (db.prepare('SELECT id FROM owner').get()) return
  const password = randomBytes(18).toString('base64url')
  await writeOwner(db, 'stack', password, null, false)
  return password
}

type Account = {
  initial: number
  protection: number
  privacyRevision: number
  username: string
  password: string
  pin: string
  normalKey: string
  privateKey: string
}
interface Ticket {
  session: string
  expiresAt: number
}
type Kind = 'login' | 'pin'

export class Auth {
  private grants = new Map<string, Ticket>()
  private pending = new Map<Kind, Promise<void>>()
  private waiting = new Set<Kind>()
  constructor(private db: DatabaseSync) {
    this.owner()
  }

  private owner() {
    const account = this.db.prepare('SELECT * FROM owner WHERE id=1').get()
    if (!account) throw new Error('账号尚未初始化')
    return account as Account
  }

  private async verify(kind: Kind, value: string, username?: string) {
    // Allow the owner's other device to wait for a running check. Keep scrypt
    // serial per credential and check the updated throttle before each attempt.
    const previous = this.pending.get(kind)
    if (previous) {
      if (this.waiting.has(kind)) throw new ApiError(429, '请在 1 秒后再试', 1)
      this.waiting.add(kind)
      await previous
      this.waiting.delete(kind)
    }
    const row = this.db.prepare('SELECT * FROM attempts WHERE kind=?').get(kind)
    const now = Date.now()
    const delay = Number(row?.retryAt ?? 0) - now
    if (delay > 0) {
      const seconds = Math.max(1, Math.ceil(delay / 1000))
      throw new ApiError(429, `请在 ${seconds} 秒后再试`, seconds)
    }
    let release!: () => void
    this.pending.set(
      kind,
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    try {
      const account = this.owner()
      const field = kind === 'pin' ? 'pin' : 'password'
      if (!account[field]) throw new ApiError(400, '请先设置四位码')
      const valid = await matches(value, account[field])
      if (
        !valid ||
        (kind === 'login' && username !== account.username) ||
        (kind === 'login' && this.owner().username !== account.username) ||
        this.owner()[field] !== account[field]
      ) {
        const failures = Number(row?.failures ?? 0) + 1
        const seconds = failures < 3 ? 0 : Math.min(900, 2 ** (failures - 3))
        this.db
          .prepare('INSERT OR REPLACE INTO attempts VALUES(?,?,?)')
          .run(kind, failures, Date.now() + 1000 * seconds)
        throw new ApiError(
          400,
          (kind === 'login' ? '账号或密码错误' : '四位码错误') +
            (seconds ? `，请在 ${seconds} 秒后再试` : ''),
          seconds,
        )
      }
      this.db.prepare('DELETE FROM attempts WHERE kind=?').run(kind)
      return account
    } finally {
      this.pending.delete(kind)
      release()
    }
  }

  private profile(): Profile {
    const { username, pin, protection, privacyRevision } = this.owner()
    return { username, hasPin: !!pin, protection: !!protection, privacyRevision }
  }

  private sessionData(expiresAt: number) {
    const account = this.owner()
    return {
      expiresAt,
      key: account.normalKey,
      ...this.profile(),
      ...(!account.protection ? { privateKey: account.privateKey } : {}),
    }
  }

  async login(username: string, password: string, replacement?: string) {
    const account = await this.verify('login', password, username)
    if (account.initial) {
      if (replacement === undefined) return { requiresPasswordChange: true as const }
      if (replacement === password) throw new ApiError(400, '请设置不同于初始密码的新密码')
      const next = await hash(replacement)
      const changed = this.db
        .prepare('UPDATE owner SET password=?, initial=0 WHERE initial=1 AND password=?')
        .run(next, account.password)
      if (!changed.changes) throw new ApiError(409, '初始密码已失效，请重新登录')
    } else if (replacement !== undefined) throw new ApiError(409, '请使用正式密码登录')
    const token = random(),
      expiresAt = Date.now() + SESSION_MS
    this.db.prepare('DELETE FROM sessions WHERE expiresAt<=?').run(Date.now())
    this.db.prepare('INSERT INTO sessions VALUES(?,?)').run(digest(token), expiresAt)
    return { token, ...this.sessionData(expiresAt) }
  }

  async changeAccount(req: FastifyRequest, input: z.infer<typeof accountChange>) {
    this.access(req)
    const owner = await this.verify('login', input.password, this.owner().username)
    const username = input.username ?? owner.username
    if (username === owner.username && input.newPassword === undefined)
      throw new ApiError(400, '账号没有变化')
    if (input.newPassword === input.password) throw new ApiError(400, '新密码不能与当前密码相同')
    const password = input.newPassword === undefined ? owner.password : await hash(input.newPassword)
    const { session } = this.access(req)
    transaction(this.db, () => {
      const changed = this.db
        .prepare('UPDATE owner SET username=?,password=? WHERE username=? AND password=?')
        .run(username, password, owner.username, owner.password)
      if (!changed.changes) throw new ApiError(409, '账号已更新，请重试')
      this.db.prepare('DELETE FROM sessions WHERE digest<>?').run(session)
    })
    for (const [token, ticket] of this.grants) if (ticket.session !== session) this.grants.delete(token)
    return this.profile()
  }

  async changePin(req: FastifyRequest, input: z.infer<typeof pinChange>) {
    const { unlocked } = this.access(req)
    if (this.owner().pin && !unlocked) throw new ApiError(403, '请先解锁')
    const owner = await this.verify('login', input.password, this.owner().username)
    const next = await hash(input.pin)
    const access = this.access(req)
    if (owner.pin && !access.unlocked) throw new ApiError(403, '请先解锁')
    const changed = this.db
      .prepare(
        'UPDATE owner SET pin=?, privacyRevision=privacyRevision+1 WHERE pin=? AND password=? AND privacyRevision=?',
      )
      .run(next, owner.pin, owner.password, owner.privacyRevision)
    if (!changed.changes) throw new ApiError(409, '账号已更新，请重试')
    this.db.prepare("DELETE FROM attempts WHERE kind='pin'").run()
    this.grants.clear()
    return this.profile()
  }

  async changeProtection(req: FastifyRequest, input: z.infer<typeof protectionChange>) {
    this.access(req)
    const owner = await this.verify('login', input.password, this.owner().username)
    if (!!owner.protection === input.enabled) throw new ApiError(409, '保护设置已更新，请刷新')
    const needsPin = input.enabled && !owner.pin
    if (needsPin && !input.pin) throw new ApiError(400, '请先设置四位码')
    if (!needsPin && input.pin) throw new ApiError(400, '请单独修改四位码')
    const pin = input.pin ? await hash(input.pin) : owner.pin
    const { expiresAt } = this.access(req)
    const result = this.db
      .prepare(
        'UPDATE owner SET protection=?, pin=?, privacyRevision=privacyRevision+1 WHERE privacyRevision=? AND password=?',
      )
      .run(+input.enabled, pin, owner.privacyRevision, owner.password)
    if (!result.changes) throw new ApiError(409, '保护设置已更新，请刷新')
    this.grants.clear()
    return this.sessionData(expiresAt)
  }

  access(req: FastifyRequest) {
    const session = digest(req.cookies[COOKIE] ?? '')
    const row = this.db
      .prepare(
        'SELECT s.expiresAt,o.protection,o.privacyRevision FROM sessions s JOIN owner o ON o.id=1 WHERE s.digest=? AND s.expiresAt>?',
      )
      .get(session, Date.now())
    if (!row) throw new ApiError(401, '请重新登录')
    const id = req.headers['x-stack-grant']
    const grant = typeof id === 'string' ? this.grants.get(id) : undefined
    if (id !== undefined && (grant?.session !== session || grant.expiresAt <= Date.now()))
      throw new ApiError(403, '页面授权已失效')
    return {
      session,
      expiresAt: Number(row.expiresAt),
      unlocked: !!grant || !row.protection,
      protection: !!row.protection,
      privacyRevision: Number(row.privacyRevision),
    }
  }

  session(req: FastifyRequest) {
    return this.sessionData(this.access(req).expiresAt)
  }

  renew(req: FastifyRequest) {
    const { session, expiresAt } = this.access(req)
    const next = Date.now() + SESSION_MS
    if (next - expiresAt < RENEW_INTERVAL) return { expiresAt }
    this.db.prepare('UPDATE sessions SET expiresAt=? WHERE digest=?').run(next, session)
    for (const grant of this.grants.values())
      if (grant.session === session && grant.expiresAt > Date.now()) grant.expiresAt = next
    return { expiresAt: next }
  }

  async unlock(req: FastifyRequest, pin: string) {
    const before = this.access(req)
    if (!before.protection) throw new ApiError(409, '私密保护已关闭')
    const { privateKey: key } = await this.verify('pin', pin)
    const { session, expiresAt, privacyRevision } = this.access(req)
    if (privacyRevision !== before.privacyRevision) throw new ApiError(409, '保护设置已更新，请重新解锁')
    for (const [k, g] of this.grants) if (g.expiresAt <= Date.now()) this.grants.delete(k)
    const token = random()
    this.grants.set(token, { session, expiresAt })
    return { token, key }
  }

  lock(req: FastifyRequest) {
    this.access(req)
    this.grants.delete(String(req.headers['x-stack-grant']))
  }

  logout(req: FastifyRequest) {
    const session = digest(req.cookies[COOKIE] ?? '')
    this.db.prepare('DELETE FROM sessions WHERE digest=?').run(session)
    for (const [k, g] of this.grants) if (g.session === session) this.grants.delete(k)
  }
}
