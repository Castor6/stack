import { test, expect } from '@playwright/test'
import { login, unlock, create, cover, loaded, upload } from './browser.js'

test.use({ serviceWorkers: 'block' })
test('late private responses cannot reopen a locked page and logout reaches other tabs', async ({
  page,
  context,
}, info) => {
  const name = '冬至' + info.project.name
  await login(page)
  await unlock(page)
  await create(page, name, '迟到的照片', '私密')
  let arrive!: () => void, release!: () => void, done!: () => void
  const waiting = new Promise<void>((resolve) => {
    arrive = resolve
  })
  const resumed = new Promise<void>((resolve) => {
    release = resolve
  })
  const complete = new Promise<void>((resolve) => {
    done = resolve
  })
  await page.route('**/original?v=*', async (route) => {
    if (!route.request().headers()['x-stack-grant']) return route.continue()
    const response = await route.fetch()
    arrive()
    await resumed
    try {
      await route.fulfill({ response })
    } catch {
    } finally {
      done()
    }
  })
  await upload(page, 1)
  await waiting
  await page.locator('header .word').click({ clickCount: 3 })
  await page.getByText('立即隐藏').click()
  await expect(cover(page, name)).toHaveCount(0)
  release()
  await complete
  await page.unrouteAll({ behavior: 'wait' })
  await expect(page.locator('body')).not.toContainText('迟到的照片')
  await expect(cover(page, name)).toHaveCount(0)
  await unlock(page)
  await loaded(cover(page, name).locator('img'))
  await cover(page, name).click()
  await page.locator('.deck').click()
  await loaded(page.locator('.current img'))
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.locator('header .word')).toBeVisible()
  await expect(cover(other, name)).toHaveCount(0)
  await expect(other.locator('footer button')).toHaveCount(0)
  await other.getByRole('button', { name: '个人中心' }).click()
  await other.getByRole('button', { name: '退出登录' }).click()
  await other.getByRole('dialog').getByRole('button', { name: '退出登录' }).click()
  for (const tab of [other, page]) {
    await tab.bringToFront()
    await expect(tab.getByLabel('账号')).toBeVisible()
    await expect(tab.locator('.deck,.sheet,.strip,.cover')).toHaveCount(0)
    await expect(tab.locator('body')).not.toContainText(name)
  }
})
