import { test, expect, type Page } from '@playwright/test'
import { create, cover, drag, loaded, login, note, unlock, upload, deckSettled } from './browser.js'
import { fixture } from './support.js'

test('three taps, default type, empty albums and refresh isolation', async ({ page }, info) => {
  const normal = '日常' + info.project.name,
    hidden = '深巷' + info.project.name
  await login(page)
  const logo = page.locator('header .word')
  await logo.click()
  await expect(page.locator('.modal')).toHaveCount(0)
  await logo.click()
  await expect(page.locator('.modal')).toHaveCount(0)
  await logo.click()
  await expect(page.getByLabel('四位码', { exact: true })).toBeVisible()
  await page.getByLabel('四位码', { exact: true }).fill('1357')
  await expect(page.locator('.error')).toContainText('四位码错误')
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).not.toContainText('私密')
  await unlock(page)
  await create(page, normal, '保留普通备注', '普通')
  await page.getByLabel('关闭', { exact: true }).click()
  await create(page, hidden, '保留私密备注', '私密')
  await page.keyboard.press('Escape')
  await expect(cover(page, hidden)).toContainText('0 张')
  await cover(page, hidden).click()
  await expect(page.locator('.details')).toContainText('保留私密备注')
  await expect(page).toHaveURL(/\/album\/[\da-f-]+$/)
  await page.reload()
  await expect(cover(page, normal)).toHaveCount(1)
  await expect(cover(page, hidden)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('私密')
  await expect(page.getByLabel('四位码', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page).toHaveURL('/')
  await page.getByLabel('上传照片', { exact: true }).click()
  await expect(page.locator('.choices')).toContainText(normal)
  await expect(page.locator('.choices')).not.toContainText(hidden)
  await page.keyboard.press('Escape')
  await unlock(page)
  await cover(page, hidden).click()
  await expect(page.locator('.details')).toContainText('保留私密备注')
  await page.keyboard.press('Escape')
  await logo.click({ clickCount: 3 })
  await page.getByText('立即隐藏').click()
  await expect(cover(page, hidden)).toHaveCount(0)
})

test('desktop full-width grid, gestures, focus, scrolling and independent notes', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 760 })
  const name = '晴日' + info.project.name
  await login(page)
  await create(page, name)
  await upload(page, 12)
  await cover(page, name).click()
  await expect(page.locator('.entry')).toBeVisible()
  await note(page, '夏末的风', '相册')
  await note(page, '第一页')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.number')).toHaveText('12 / 12')
  await expect(page.locator('.photo-note')).toHaveCount(0)
  await expect(page.locator('.album-note')).toHaveText('夏末的风')
  await deckSettled(page.locator('.deck'))
  await drag(page, page.locator('.deck'), -180, 0)
  await expect(page.locator('.number')).toHaveText('1 / 12')
  await expect(page.locator('.photo-note')).toHaveText('第一页')
  await page.locator('.swap').click()
  for (const [width, cols] of [
    [1024, 3],
    [1440, 4],
    [1920, 6],
    [1440, 4],
  ]) {
    await page.setViewportSize({ width, height: 760 })
    await expect
      .poll(() =>
        page
          .locator('.tiles')
          .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
      )
      .toBe(cols)
    await expect(page.locator('.entry,.frames,.strip')).toHaveCount(0)
  }
  const last = page.locator('.cell').last()
  await last.scrollIntoViewIfNeeded()
  const scroll = await page.evaluate(() => window.scrollY)
  expect(scroll).toBeGreaterThan(0)
  await last.click()
  await expect(page.locator('.sheet-count')).toHaveText('12 / 12')
  await loaded(page.locator('.current img'))
  await expect(page.locator('.viewer')).not.toContainText(/分享|复制|下载|放大/)
  await page.locator('.info').click()
  await expect(page.locator('.properties')).toContainText('照片-11.webp')
  await expect(page.locator('.veil')).toHaveCSS('backdrop-filter', /blur\(/)
  const sheet = (await page.locator('.sheet').boundingBox())!
  const viewport = page.viewportSize()!
  expect(sheet.x).toBeGreaterThan(0)
  expect(sheet.y).toBeGreaterThan(0)
  expect(sheet.x + sheet.width).toBeLessThan(viewport.width)
  expect(sheet.y + sheet.height).toBeLessThan(viewport.height)
  await page.locator('.thumb').nth(10).click()
  await expect(page.locator('.properties')).toContainText('照片-10.png')
  await page.keyboard.press('Escape')
  await expect(page.locator('.viewer')).toHaveCount(0)
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - scroll)).toBeLessThan(2)
  await expect(page.locator('.highlighted')).toHaveAttribute('aria-current', 'true')
  await page.locator('.swap').click()
  await expect(page.locator('.number')).toHaveText('11 / 12')
  await page.locator('.little').first().click()
  await expect(page.locator('.photo-note')).toHaveText('第一页')
})

test.describe('simulated interrupted transfer', () => {
  test.use({ serviceWorkers: 'block' })
  test('drop into target and retry only the failed file', async ({ page }, info) => {
    const name = '落叶' + info.project.name
    await login(page)
    await create(page, name)
    await page.keyboard.press('Escape')
    const attempts: string[] = []
    await page.route('**/albums/*/photos', async (route) => {
      attempts.push(route.request().headers()['x-upload-id'])
      if (attempts.length === 2) await route.fulfill({ status: 500, json: { error: '网络中断' } })
      else await route.continue()
    })
    const source = (await fixture()).toString('base64')
    await page.evaluate((encoded) => {
      const dt = new DataTransfer()
      const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
      for (let i = 0; i < 3; i++)
        dt.items.add(new File([bytes], 'drop-' + i + '.jpg', { type: 'image/jpeg' }))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }))
    }, source)
    await page.locator('.pick').filter({ hasText: name }).click()
    await page.getByText('重试失败的 1 张').click()
    await page.getByRole('button', { name: '完成' }).click()
    expect(attempts.length).toBe(4)
    expect(attempts[1]).toBe(attempts[3])
    await expect(cover(page, name)).toContainText('3 张')
  })
})

async function centered(page: Page) {
  const rect = (await page.locator('.print').first().boundingBox())!
  const screen = page.viewportSize()!
  expect(Math.abs(rect.x + rect.width / 2 - screen.width / 2)).toBeLessThan(1)
  expect(Math.abs(rect.y + rect.height / 2 - screen.height / 2)).toBeLessThan(1)
  expect(Math.abs(rect.width - rect.height)).toBeLessThan(1)
}

test('mobile tools and centering with wrapped notes and view changes', async ({ page }, info) => {
  const name = '街角' + info.project.name
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  const tools = page.locator('.tools button')
  const positions = await tools.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
  expect(positions.length).toBe(3)
  for (const b of positions) {
    expect(b.width).toBeGreaterThanOrEqual(44)
    expect(b.height).toBeGreaterThanOrEqual(44)
  }
  await expect(page.locator('.tools [title]')).toHaveCount(0)
  await create(page, name)
  await upload(page)
  await cover(page, name).click()
  await expect(page.locator('.deck')).toBeVisible()
  const actual = await tools.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
  expect(actual).toEqual(positions)
  const swap = (await page.locator('.swap').boundingBox())!
  expect(swap.y).toBeGreaterThan(positions[2].bottom)
  expect(swap.x).toBeCloseTo(positions[2].x, 1)
  await centered(page)
  await note(
    page,
    '上次也在这个路口看见一只橘猫。今天它躲在车棚边上，旁边有两只跟它长得一样的小橘猫。',
    '相册',
  )
  await note(page, '第一张照片很长的备注，换过几次行，照片也要留在原位。'.repeat(2))
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [390, 844],
    [430, 932],
  ]) {
    await page.setViewportSize({ width, height })
    await centered(page)
    await page.locator('.swap').click()
    await expect(page.locator('.cell')).toHaveCount(4)
    await page.locator('.swap').click()
    await centered(page)
  }
})
