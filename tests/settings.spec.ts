import { test, expect, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../server/db.js'
import { initialize } from '../server/auth.js'
import { config } from '../server/config.js'
import { buildApp } from '../server/app.js'
import { SESSION_MS, RENEW_INTERVAL } from '../shared/model.js'
import { login, create, cover, upload, note } from './browser.js'
import { setup, account } from './support.js'

function accountUpdateFields(page: Page) {
  const updates: string[][] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/account') && request.method() === 'PATCH')
      updates.push(Object.keys(request.postDataJSON()).sort())
  })
  return updates
}

test('first login, hidden PIN settings, username, password and active session renewal', async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'stack-bootstrap-'))
  const db = openDatabase(dir)
  const initial = await initialize(db)
  const app = await buildApp({ ...config(), dbDir: dir, photos: join(dir, 'photos'), secure: false })
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const fill = (name: string, value: string) => page.getByLabel(name, { exact: true }).fill(value)
    const triplet = () => page.locator('header .word').click({ clickCount: 3 })
    await page.goto(url)
    await fill('账号', 'stack')
    await fill('密码', initial!)
    await button('登录').click()
    await expect(page.getByText('设置登录密码')).toBeVisible()
    await fill('新密码', 'abc12345')
    await fill('确认新密码', 'abc12346')
    await button('保存并登录').click()
    await expect(page.getByRole('alert')).toContainText('不一致')
    await fill('确认新密码', 'abc12345')
    await button('保存并登录').click()
    await button('个人中心').click()
    await expect(page.getByRole('dialog')).not.toContainText('四位')
    await expect(button('私密设置')).toHaveCount(0)
    const updates = accountUpdateFields(page)
    await button('修改账密').click()
    await fill('当前登录密码', 'abc12345')
    await expect(button('保存')).toBeDisabled()
    await fill('新账号', ' stack ')
    await expect(button('保存')).toBeDisabled()
    await fill('新账号', ' new-owner ')
    await button('保存').click()
    await expect(page.locator('.identity')).toContainText('new-owner')
    await expect(page.getByRole('status')).toHaveText('账号已更新')
    await button('修改账密').click()
    await fill('当前登录密码', 'abc12345')
    await fill('新登录密码', 'newpass8')
    await fill('确认新密码', 'newpass8')
    await button('保存').click()
    await expect(page.locator('.identity')).toContainText('new-owner')
    await expect(page.getByRole('status')).toHaveText('登录密码已更新')
    expect(updates).toEqual([
      ['password', 'username'],
      ['newPassword', 'password'],
    ])
    await button('个人中心').click()
    await triplet()
    await page.mouse.click(3, 3)
    await expect(page.getByRole('dialog', { name: '设置四位码' })).toBeVisible()
    await expect(button('返回私密设置')).toHaveCount(0)
    const savePin = async (pin: string) => {
      await fill('当前登录密码', 'newpass8')
      await fill('新四位码', pin)
      await fill('确认四位码', pin)
      await button('保存').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await savePin('0011')
    await button('个人中心').click()
    await button('私密设置').click()
    await button('修改四位码').click()
    await savePin('0002')
    await triplet()
    await fill('四位码', '0002')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await button('个人中心').click()
    await button('退出登录').click()
    await button('退出登录').click()
    await fill('账号', 'new-owner')
    await fill('密码', 'newpass8')
    await button('登录').click()
    await expect(button('个人中心')).toBeVisible()
    const old = Date.now() + SESSION_MS - RENEW_INTERVAL - 10000
    db.prepare('UPDATE sessions SET expiresAt=?').run(old)
    const renewal = page.waitForResponse((r) => r.url().endsWith('/api/session/renew'))
    await page.reload()
    expect((await renewal).status()).toBe(200)
    expect(Number(db.prepare('SELECT expiresAt FROM sessions').get()?.expiresAt)).toBeGreaterThan(
      old + RENEW_INTERVAL,
    )
  } finally {
    db.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('a combined account update validates both fields and saves once before returning to the profile', async ({
  browser,
}) => {
  const env = await setup(true)
  const page = await browser.newPage({ baseURL: env.url, viewport: { width: 320, height: 568 } })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const profile = page.getByRole('dialog', { name: '个人中心' })
  const updates = accountUpdateFields(page)
  try {
    await login(page)
    await button('个人中心').click()
    await button('修改账密').click()
    await field('新账号').fill('combined-owner')
    await field('新登录密码').fill('combined-pass')
    await field('确认新密码').fill('mismatched')
    await expect(button('保存')).toBeDisabled()
    await field('当前登录密码').fill('incorrect')
    await button('保存').click()
    await expect(page.getByRole('alert')).toContainText('两次密码输入不一致')
    expect(updates).toHaveLength(0)
    await field('确认新密码').fill('combined-pass')
    await button('保存').click()
    await expect(page.getByRole('alert')).toContainText('密码错误')
    await expect(field('当前登录密码')).toHaveValue('')
    await expect(field('新账号')).toHaveValue('combined-owner')
    expect((await (await page.request.get('/api/session')).json()).username).toBe(account.username)
    await field('当前登录密码').fill(account.password)
    await button('保存').click()
    await expect(profile.getByRole('status')).toHaveText('账号和登录密码已更新')
    await expect(profile.locator('.identity')).toHaveText('combined-owner')
    const keys = ['newPassword', 'password', 'username']
    expect(updates).toEqual([keys, keys])
    await expect.poll(() => page.evaluate(() => history.state.page.dialog)).toBe('profile')
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await button('个人中心').click()
    await button('退出登录').click()
    await button('退出登录').click()
    await field('账号').fill('combined-owner')
    await field('密码').fill('combined-pass')
    await button('登录').click()
    await expect(button('个人中心')).toBeVisible()
  } finally {
    await page.close()
    await env.app.close()
    env.cleanup()
  }
})

test('expanded notes, album-specific edits, link, split, merge and remove', async ({ page }, info) => {
  const prefix = info.project.name
  const a = prefix + '散步',
    b = prefix + '精选',
    c = prefix + '午后'
  const memo = '清晨沿着湖边走，留下一张照片。\n'.repeat(500) + '最后一行'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const read = async (selector: string) => {
    await page
      .locator(selector + ' .readMore')
      .first()
      .click()
    await expect(page.locator('.fullNote')).toHaveText(memo)
    await button('关闭').click()
  }
  await login(page)
  await create(page, b, '精挑细选')
  await button('编辑相册备注').click()
  await page.locator('.modal textarea').fill('绕着山脚转了好久，才找到这片树林。'.repeat(6))
  await button('保存').click()
  await expect(cover(page, b).locator('.readMore')).toBeVisible()
  await create(page, a, memo)
  await upload(page, 3)
  await read('.cover')
  await cover(page, a).click()
  await read('.reader')
  await note(page, memo)
  await page.locator('.deck').click()
  await read('.inscription')
  await button('收起大图').click()
  await button('整理相册').click()
  const selectTarget = async (name: string) => {
    const opt = page.locator('select option').filter({ hasText: name })
    await page.getByLabel('目标相册').selectOption((await opt.getAttribute('value'))!)
  }
  const chooseAction = async (action: string) => {
    await page.getByRole('combobox', { name: '操作', exact: true }).selectOption(action)
  }
  await expect(page.locator('.organizer form')).toHaveCount(0)
  await chooseAction('link')
  await selectTarget(b)
  await expect(page.locator('.organizer .selection')).toContainText('已选 0 / 3 张')
  await expect(button('添加到相册')).toBeDisabled()
  await button('选择第1张照片').click()
  await button('添加到相册').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button('返回全部相册').click()
  await expect(cover(page, b)).toContainText('1 张')
  await cover(page, b).click()
  await note(page, '只在精选中可见')
  await button('返回全部相册').click()
  await cover(page, a).click()
  await expect(page.locator('.photo-note')).toContainText('清晨')
  await button('整理相册').click()
  await chooseAction('split')
  await page.getByLabel('新相册名称').fill(c)
  await button('选择第1张照片').click()
  await button('选择第2张照片').click()
  await button('拆分为新相册').click()
  await button('确认拆分为新相册').click()
  await expect(page.locator('.number')).toHaveText('1 / 1')
  await button('返回全部相册').click()
  await cover(page, c).click()
  await button('整理相册').click()
  await chooseAction('remove')
  await button('选择第1张照片').click()
  await button('从相册移除').click()
  await button('确认从相册移除').click()
  await expect(page.locator('.number')).toHaveText('1 / 1')
  await button('整理相册').click()
  await chooseAction('merge')
  await selectTarget(a)
  await button('合并相册').click()
  await button('确认合并相册').click()
  await expect(cover(page, c)).toHaveCount(0)
  await expect(cover(page, a)).toContainText('2 张')
  await cover(page, b).click()
  await expect(page.locator('.photo-note')).toHaveText('只在精选中可见')
  await button('整理相册').click()
  await chooseAction('move')
  await selectTarget(a)
  await button('选择第1张照片').click()
  await button('移动到相册').click()
  await button('确认移动到相册').click()
  await expect(cover(page, b)).toContainText('0 张')
  await expect(cover(page, a)).toContainText('3 张')
})
