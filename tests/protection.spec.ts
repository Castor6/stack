import { test, expect, type Page } from '@playwright/test'
import { login, create, cover, upload, loaded, unlock } from './browser.js'
import { setup, account } from './support.js'
import { openDatabase } from '../server/db.js'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('settings verify the password, sync with a second device, and revoke all private content', async ({
  browser,
}) => {
  const env = await setup(true)
  const first = await browser.newPage({ baseURL: env.url, viewport: { width: 390, height: 844 } })
  const otherContext = await browser.newContext({ baseURL: env.url })
  const other = await otherContext.newPage()
  const name = '庭院留影'
  const toggle = first.getByRole('switch', { name: '私密保护' })
  const openSettings = async () => {
    await button(first, '个人中心').click()
    await button(first, '私密设置').click()
    await expect(first).toHaveURL(env.url + '/settings')
  }
  const password = first.getByLabel('当前登录密码', { exact: true })
  try {
    await login(first)
    await login(other)
    await first.bringToFront()
    await unlock(first)
    await create(first, name, '相册私密内容', '私密')
    await upload(first, 3)
    await expect(cover(first, name)).toContainText('私密')
    await expect(cover(other, name)).toHaveCount(0)
    await cover(first, name).click()
    await expect(first.locator('.deck')).toBeVisible()
    await openSettings()
    await expect(toggle).toBeChecked()
    await toggle.click()
    await password.fill('incorrect')
    await button(first, '关闭保护').click()
    await expect(first.getByRole('alert')).toContainText('密码错误')
    await expect(password).not.toBeFocused()
    await expect(toggle).toBeChecked()
    await expect(cover(other, name)).toHaveCount(0)
    await password.fill(account.password)
    await button(first, '关闭保护').click()
    await expect(toggle).not.toBeChecked()
    await expect(cover(other, name)).toContainText('私密')
    await expect(first.getByRole('status')).toContainText('已关闭保护')
    await first.goBack()
    await expect(first.getByRole('dialog', { name: '个人中心' })).toBeVisible()
    await expect(button(first, '私密设置')).toBeVisible()
    await button(first, '个人中心').click()
    await first.locator('header .word').click({ clickCount: 6 })
    await expect(first.getByRole('dialog')).toHaveCount(0)
    await first.reload()
    await loaded(cover(first, name).locator('img'))
    await button(first, '新建相册').click()
    await expect(button(first, '普通')).toHaveAttribute('aria-pressed', 'true')
    await button(first, '私密').click()
    await first.getByLabel('相册名称').fill('关保护后新建')
    await button(first, '创建相册').click()
    await expect(first.locator('.dropzone')).toBeVisible()
    await button(first, '关闭').click()
    await expect(cover(first, '关保护后新建')).toContainText('私密')
    await other.bringToFront()
    await cover(other, name).click()
    await other.locator('.deck').click()
    await loaded(other.locator('.current img'))
    const url = other.url()
    const blob = await other.locator('.current img').getAttribute('src')
    const settingsTab = await otherContext.newPage()
    await settingsTab.goto(env.url + '/settings')
    await settingsTab.getByRole('switch').click()
    await expect(settingsTab.getByLabel('当前登录密码', { exact: true })).toBeVisible()
    await first.bringToFront()
    await openSettings()
    await toggle.click()
    await password.fill(account.password)
    await button(first, '开启保护').click()
    await expect(first.getByRole('dialog', { name: '个人中心' })).toBeVisible()
    await expect(button(first, '私密设置')).toHaveCount(0)
    await expect(toggle).toHaveCount(0)
    await expect(first).toHaveURL(env.url + '/')
    await expect(settingsTab.getByRole('dialog', { name: '个人中心' })).toBeVisible()
    await expect(settingsTab.getByRole('switch')).toHaveCount(0)
    await expect(settingsTab.locator('body')).not.toContainText('私密设置')
    await expect(settingsTab).toHaveURL(env.url + '/')
    await settingsTab.close()
    await expect(cover(first, name)).toHaveCount(0)
    await expect(cover(first, '关保护后新建')).toHaveCount(0)
    await expect(other.locator('.viewer,.deck,.sheet,.strip')).toHaveCount(0)
    await expect(other.locator('body')).not.toContainText(name)
    await expect(other).toHaveURL(env.url + '/')
    const valid = await other.evaluate(async (url) => {
      try {
        return (await fetch(url!)).ok
      } catch {
        return false
      }
    }, blob)
    expect(valid).toBe(false)
    await other.bringToFront()
    await other.goto(url)
    await expect(other.getByLabel('四位码', { exact: true })).toBeVisible()
    await other.getByLabel('四位码', { exact: true }).fill(account.pin)
    await expect(other.locator('.viewer')).toBeVisible()
    await loaded(other.locator('.current img'))
  } finally {
    await first.close()
    await otherContext.close()
    await env.app.close()
    env.cleanup()
  }
})

test('enabling protection for the first time keeps the open grid and requires a confirmed PIN', async ({
  browser,
}) => {
  const env = await setup(true)
  const page = await browser.newPage({ baseURL: env.url, viewport: { width: 320, height: 568 } })
  const db = openDatabase(env.options.dbDir)
  db.prepare("UPDATE owner SET pin='', protection=0").run()
  db.close()
  const toggle = page.getByRole('switch', { name: '私密保护' })
  const password = page.getByLabel('当前登录密码', { exact: true })
  try {
    await login(page)
    await button(page, '新建相册').click()
    await page.getByLabel('相册名称').fill('普通相册')
    await button(page, '创建相册').click()
    await upload(page, 3)
    await cover(page, '普通相册').click()
    await button(page, '切换至网格').click()
    await expect(page).toHaveURL(/\/album\/[\da-f-]+\?view=grid$/)
    const grid = page.url()
    await page.locator('.cell').nth(2).click()
    await button(page, '收起大图').click()
    await expect(page).toHaveURL(grid)
    await button(page, '个人中心').click()
    await button(page, '私密设置').click()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await password.fill(account.password)
    await page.getByLabel('新四位码', { exact: true }).fill('0012')
    await page.getByLabel('确认四位码', { exact: true }).fill('0013')
    await button(page, '开启保护').click()
    await expect(page.getByRole('alert')).toContainText('不一致')
    await page.getByLabel('确认四位码', { exact: true }).fill('0012')
    await button(page, '开启保护').click()
    await expect(page.getByRole('dialog', { name: '个人中心' })).toBeVisible()
    await expect(button(page, '私密设置')).toHaveCount(0)
    await expect(page).toHaveURL(grid)
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(grid)
    await expect(page.locator('.cell').nth(2)).toHaveAttribute('aria-current', 'true')
    await page.goBack()
    await expect(page).toHaveURL(env.url + '/')
    await page.locator('header .word').click({ clickCount: 3 })
    await page.getByLabel('四位码', { exact: true }).fill('0012')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    await page.close()
    await env.app.close()
    env.cleanup()
  }
})

test('a suspended page checks access before revealing photos after a missed lock', async ({
  browser,
}) => {
  const env = await setup(true)
  const page = await browser.newPage({ baseURL: env.url, serviceWorkers: 'block' })
  let resume!: () => void
  const paused = new Promise<void>((resolve) => {
    resume = resolve
  })
  const name = '暂时离开'
  const visibility = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  try {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'EventSource', { value: undefined })
    })
    await login(page)
    await unlock(page)
    await create(page, name, '临时备注', '私密')
    await upload(page, 1)
    await cover(page, name).click()
    await page.locator('.deck').click()
    await loaded(page.locator('.current img'))
    await visibility(true)
    await expect(page.locator('.viewer')).toBeHidden()
    for (const enabled of [false, true]) {
      const response = await page.request.put('/api/account/protection', {
        data: { enabled, password: account.password },
        headers: { 'x-stack': '1' },
      })
      expect(response.status()).toBe(200)
    }
    await page.route('**/api/session', async (route) => {
      await paused
      await route.continue()
    })
    const check = page.waitForRequest('**/api/session')
    await visibility(false)
    await check
    await expect(page.locator('.viewer')).toHaveCount(1)
    await expect(page.locator('.viewer')).toBeHidden()
    resume()
    await expect(page.locator('.viewer,.deck')).toHaveCount(0)
    await expect(page.locator('header .word')).toBeVisible()
    await expect(cover(page, name)).toHaveCount(0)
    await expect(page).toHaveURL(env.url + '/')
  } finally {
    resume()
    await page.close()
    await env.app.close()
    env.cleanup()
  }
})

test('a resumed page stays private when the session succeeds but albums cannot refresh', async ({
  browser,
}) => {
  const env = await setup(true)
  const page = await browser.newPage({ baseURL: env.url, serviceWorkers: 'block' })
  const name = '远山薄雾'
  try {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'EventSource', { value: undefined })
    })
    await login(page)
    await create(page, name)
    await upload(page, 1)
    await cover(page, name).click()
    await page.locator('.deck').click()
    await loaded(page.locator('.current img'))
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(page.locator('.viewer')).toBeHidden()
    const db = openDatabase(env.options.dbDir)
    db.prepare('UPDATE albums SET isPrivate=1 WHERE name=?').run(name)
    db.close()
    await page.route('**/api/albums**', (route) => route.abort())
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(button(page, '重新连接')).toBeVisible()
    await expect(page.locator('.reader,.viewer')).toHaveCount(0)
    await page.unroute('**/api/albums**')
    await button(page, '重新连接').click()
    await expect(page.locator('header .word')).toBeVisible()
    await expect(cover(page, name)).toHaveCount(0)
  } finally {
    await page.close()
    await env.app.close()
    env.cleanup()
  }
})

test('a remote privacy change preserves an unfinished note in a normal album', async ({ browser }) => {
  const env = await setup(true)
  const page = await browser.newPage({ baseURL: env.url })
  try {
    await login(page)
    await create(page, '晴天')
    await upload(page, 1)
    await cover(page, '晴天').click()
    await button(page, '编辑照片备注').click()
    const address = page.url()
    const draft = '还没有写完的普通照片备注'
    await page.locator('.modal textarea').fill(draft)
    for (const enabled of [false, true]) {
      const synced = page.waitForResponse(
        (response) => response.url().endsWith('/api/albums?summary=1') && response.ok(),
      )
      const response = await page.request.put('/api/account/protection', {
        data: { enabled, password: account.password },
        headers: { 'x-stack': '1' },
      })
      expect(response.status()).toBe(200)
      await synced
      await expect(page.locator('.modal textarea')).toHaveValue(draft)
      await expect(page).toHaveURL(address)
    }
    await button(page, '保存').click()
    await expect(page.locator('.photo-note')).toContainText(draft)
  } finally {
    await page.close()
    await env.app.close()
    env.cleanup()
  }
})
