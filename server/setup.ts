import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { configure, setupSchema } from './auth.js'
import { config } from './config.js'
import { openDatabase } from './db.js'

async function promptCredentials() {
  if (!process.stdin.isTTY)
    throw new Error('请用交互终端设置账号，或传入 STACK_USER、STACK_PASSWORD 和 STACK_PIN。')
  let hidden = false
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk)
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: true })
  async function secret(label: string) {
    process.stdout.write(label)
    hidden = true
    try {
      return await rl.question('')
    } finally {
      hidden = false
      process.stdout.write('\n')
    }
  }
  try {
    const username = await rl.question('账号：')
    const password = await secret('登录密码（至少 8 个字符）：')
    if ((await secret('重复登录密码：')) !== password) throw new Error('两次密码输入不一致')
    const pin = await secret('独立四位数字码：')
    if ((await secret('重复四位数字码：')) !== pin) throw new Error('两次数字码输入不一致')
    return { username, password, pin }
  } finally {
    rl.close()
  }
}
try {
  const { STACK_USER: username, STACK_PASSWORD: password, STACK_PIN: pin } = process.env
  const input = setupSchema.safeParse(
    username || password || pin ? { username, password, pin } : await promptCredentials(),
  )
  if (!input.success) throw new Error('请输入 1–64 个字符的账号、8–256 个字符的密码和四位数字码。')
  const db = openDatabase(config().dbDir)
  try {
    await configure(db, input.data, process.argv.includes('--reset'))
    console.log('stack 账号设置完成。')
  } finally {
    db.close()
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : '设置失败')
  process.exitCode = 1
}
