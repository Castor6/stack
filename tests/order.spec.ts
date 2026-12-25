import { test, expect, type Locator, type Page } from '@playwright/test'
import type { Album, AlbumView } from '../shared/model.js'
import { login, create, upload, cover, dragBetween, unlock } from './browser.js'

type Point = { x: number; y: number }
type EventName = 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel'

async function center(el: Locator): Promise<Point> {
  const rect = (await el.boundingBox())!
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

async function finger(page: Page, chromium: boolean) {
  const session = chromium ? await page.context().newCDPSession(page) : undefined
  let start: Locator, point: Point
  async function send(type: EventName, at: Point) {
    point = at
    const ended = type === 'touchEnd' || type === 'touchCancel'
    if (session) {
      await session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: ended ? [] : [{ id: 1, ...at }],
      })
    } else {
      // Playwright WebKit supports real taps but only DOM events for a continuous touch.
      const touch = { identifier: 1, clientX: at.x, clientY: at.y }
      await start.dispatchEvent(type.toLowerCase(), {
        touches: ended ? [] : [touch],
        changedTouches: [touch],
      })
    }
  }
  return {
    async down(target: Locator, hold = true) {
      start = target
      await send('touchStart', await center(target))
      if (hold) await expect(page.locator('.orderLifted')).toHaveCount(1, { timeout: 2500 })
    },
    async slide(to: Point) {
      const from = point
      for (let i = 1; i <= 5; i++)
        await send('touchMove', {
          x: from.x + ((to.x - from.x) * i) / 5,
          y: from.y + ((to.y - from.y) * i) / 5,
        })
    },
    async secondFinger() {
      const x = point.x + 35,
        y = point.y + 14
      if (session)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [
            { id: 1, ...point },
            { id: 2, x, y },
          ],
        })
      else {
        const second = { identifier: 2, clientX: x, clientY: y }
        await start.dispatchEvent('touchstart', {
          touches: [{ identifier: 1, clientX: point.x, clientY: point.y }, second],
          changedTouches: [second],
        })
      }
    },
    up: () => send('touchEnd', point),
    cancel: () => send('touchCancel', point),
  }
}

const buttons = (page: Page) => (name: string) => page.getByRole('button', { name, exact: true })

async function albumList(page: Page): Promise<Album[]> {
  return (await page.request.get('/api/albums')).json()
}
async function details(page: Page, name: string): Promise<AlbumView> {
  const id = (await albumList(page)).find((a) => a.name === name)!.id
  return (await page.request.get('/api/albums/' + id)).json()
}

test.describe('long press ordering', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('drag across rows, save on release, undo, and keep the selected photo', async ({
    page,
    browserName,
  }, info) => {
    const touch = await finger(page, browserName === 'chromium')
    const [a, b, c] = ['春序', '夏序', '秋序'].map((s) => info.project.name + s)
    const button = buttons(page)
    const cards = page.locator('.cover')
    const cells = page.locator('.cell')
    const labels = page.locator('.cover .label')
    await login(page)
    await create(page, a)
    await upload(page, 4)
    for (const other of [b, c]) {
      await create(page, other)
      await button('关闭').tap()
    }
    const names = async () => (await albumList(page)).slice(0, 3).map((item) => item.name)
    await expect(labels.first()).toHaveText(c)
    await button('个人中心').tap()
    await expect(button('相册排序')).toHaveCount(0)
    await button('个人中心').tap()
    const drop = await center(cards.nth(2))
    for (let i = 0; i < 2; i++) {
      await touch.down(cards.first())
      await touch.slide(drop)
      await expect
        .poll(() => cards.nth(1).evaluate((el) => (el as HTMLElement).style.translate))
        .not.toBe('')
      expect(await names()).toEqual([c, b, a])
      await touch.up()
      await expect(button('撤销')).toBeVisible()
      await expect(labels.nth(2)).toHaveText(c)
      expect(await names()).toEqual([b, a, c])
      if (!i) {
        await button('撤销').tap()
        await expect(page.getByRole('status')).toHaveText('已撤销排序')
        expect(await names()).toEqual([c, b, a])
      }
    }
    await page.reload()
    await expect(labels.nth(1)).toHaveText(a)
    await cover(page, a).tap()
    await button('整理相册').tap()
    await expect(page.locator('option[value=order]')).toHaveCount(0)
    await button('关闭').tap()
    await button('切换至网格').tap()
    const before = (await details(page, a)).photos.map((p) => p.id)
    const first = await center(cells.first())
    await touch.down(cells.nth(3))
    await touch.slide(first)
    await touch.cancel()
    await expect(page.locator('.orderLifted')).toHaveCount(0)
    await expect(button('撤销')).toHaveCount(0)
    await expect(cells.first()).toHaveAttribute('aria-current', 'true')
    await touch.down(cells.nth(3))
    await touch.slide(first)
    await touch.up()
    await expect(button('撤销')).toBeVisible()
    await expect(cells.nth(1)).toHaveAttribute('aria-current', 'true')
    const updated = await details(page, a)
    expect(updated.photos.map((p) => p.id)).toEqual([before[3], ...before.slice(0, 3)])
    expect(updated.cover?.id).toBe(before[3])
    await button('撤销').tap()
    await expect(page.getByRole('status')).toHaveText('已撤销排序')
    await expect(cells.first()).toHaveAttribute('aria-current', 'true')
    const restored = await details(page, a)
    expect(restored.photos.map((p) => p.id)).toEqual(before)
    expect(restored.cover?.id).toBe(before[0])
    await cells.first().tap()
    await expect(page.locator('.sheet')).toBeVisible()
  })

  test('swipes, multi-touch cancellation, edge scrolling in both directions and landscape', async ({
    page,
    browserName,
  }, info) => {
    const touch = await finger(page, browserName === 'chromium')
    const name = info.project.name + '长序'
    const cells = page.locator('.cell')
    const button = buttons(page)
    await login(page)
    await create(page, name)
    await upload(page, 14)
    await cover(page, name).tap()
    await button('切换至网格').tap()
    await expect(cells).toHaveCount(14)
    const initial = (await details(page, name)).photos.map((p) => p.id)
    await touch.down(cells.nth(3), false)
    await touch.slide(await center(cells.nth(1)))
    await touch.up()
    if (browserName === 'chromium') {
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
      // A compositor fling can continue after the main thread observes a few idle frames.
      await expect
        .poll(() =>
          page.evaluate(async () => {
            window.scrollTo(0, 0)
            for (let i = 0; i < 5; i++) {
              await new Promise(requestAnimationFrame)
              if (scrollY !== 0) return false
            }
            return true
          }),
        )
        .toBe(true)
      await expect(cells.first()).toBeInViewport({ ratio: 1 })
    }
    await expect(page.locator('.orderLifted')).toHaveCount(0)
    await expect(button('撤销')).toHaveCount(0)
    await touch.down(cells.first())
    await touch.slide(await center(cells.nth(2)))
    await touch.secondFinger()
    await expect(page.locator('.orderLifted')).toHaveCount(0)
    await touch.cancel()
    await expect(button('撤销')).toHaveCount(0)
    await touch.down(cells.first())
    await touch.slide({ x: 285, y: 840 })
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - scrollY),
      )
      .toBeLessThan(2)
    await touch.up()
    await expect(button('撤销')).toBeVisible()
    await expect(cells.last()).toHaveAttribute('aria-current', 'true')
    expect((await details(page, name)).photos.at(-1)?.id).toBe(initial[0])
    await touch.down(cells.last())
    await touch.slide({ x: 102, y: 4 })
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
    await touch.up()
    await expect(button('撤销')).toBeVisible()
    await expect(cells.first()).toHaveAttribute('aria-current', 'true')
    expect((await details(page, name)).photos.map((p) => p.id)).toEqual(initial)
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(cells.first()).toBeInViewport()
    const target = await center(cells.nth(1))
    await touch.down(cells.first())
    await touch.slide(target)
    await touch.up()
    await expect(cells.nth(1)).toHaveAttribute('aria-current', 'true')
    await expect(button('撤销')).toBeVisible()
  })
})

test.describe('order error handling', () => {
  test.use({ serviceWorkers: 'block' })
  test('mouse drag and keyboard moves, undo expiry, save failures and icon buttons', async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1240, height: 900 })
    const name = info.project.name + '鼠标序'
    const button = buttons(page)
    await login(page)
    await create(page, name)
    await upload(page, 5)
    await cover(page, name).click()
    await expect(page.locator('.readerActions button')).toHaveText(['', ''])
    await expect(page.locator('.readerActions svg')).toHaveCount(2)
    await button('切换至网格').click()
    await expect(button('切换至叠放').locator('.stackIcon')).toHaveCount(1)
    const cells = page.locator('.cell')
    const ids = async () => (await details(page, name)).photos.map((p) => p.id)
    const initial = await ids()
    await page.route(
      '**/api/albums/*/order',
      (route) => route.fulfill({ status: 500, json: { error: '暂时无法保存' } }),
      { times: 1 },
    )
    await dragBetween(page, cells.first(), cells.nth(1))
    await expect(page.getByRole('status')).toHaveText('保存失败，已恢复原顺序')
    await expect(cells.first()).toHaveAttribute('aria-current', 'true')
    expect(await ids()).toEqual(initial)
    await dragBetween(page, cells.first(), cells.nth(1))
    await expect(button('撤销')).toBeVisible()
    await expect(cells.nth(1)).toHaveAttribute('aria-current', 'true')
    expect(await ids()).toEqual([initial[1], initial[0], ...initial.slice(2)])
    await expect(button('撤销')).toBeHidden({ timeout: 6500 })
    await cells.nth(1).press('Alt+ArrowLeft')
    await expect(button('撤销')).toBeVisible()
    await expect(cells.first()).toHaveAttribute('aria-current', 'true')
    expect(await ids()).toEqual(initial)
    await button('切换至叠放').click()
    await expect(button('撤销')).toHaveCount(0)
    await expect(page.locator('.deck')).toBeVisible()
  })

  test('locked album slots survive ordering, failed undo and reload', async ({ page }, info) => {
    const [a, b, c] = ['风声', '藏心', '雨过'].map((t) => info.project.name + t)
    const button = buttons(page)
    const names = () =>
      page.locator('.cover .label').evaluateAll((els) => els.slice(0, 3).map((e) => e.textContent))
    await login(page)
    await create(page, a)
    await button('关闭').click()
    await unlock(page)
    await create(page, b, '', '私密')
    await button('关闭').click()
    await create(page, c, '千山暮雪，回首流年。'.repeat(50), '普通')
    await button('关闭').click()
    await expect.poll(names).toEqual([c, b, a])
    await page.locator('header .word').click({ clickCount: 3 })
    await button('立即隐藏').click()
    await expect(cover(page, b)).toHaveCount(0)
    await cover(page, c).locator('.readMore').click()
    await expect(page.getByRole('dialog', { name: '相册备注' })).toBeVisible()
    await button('关闭').click()
    await dragBetween(page, cover(page, c), cover(page, a))
    await expect(button('撤销')).toBeVisible()
    await page.route(
      '**/api/albums/order',
      (route) => route.fulfill({ status: 503, json: { error: '暂时不可用' } }),
      { times: 1 },
    )
    await button('撤销').click()
    await expect(page.getByRole('status')).toHaveText('撤销失败，已保留上次排序')
    await expect(page.locator('.cover .label').first()).toHaveText(a)
    await page.reload()
    await expect(cover(page, a)).toBeVisible()
    await expect(cover(page, b)).toHaveCount(0)
    await unlock(page)
    await expect.poll(names).toEqual([a, b, c])
    await dragBetween(page, cover(page, b), cover(page, a))
    await expect(button('撤销')).toBeVisible()
    await expect.poll(names).toEqual([b, a, c])
    await button('撤销').click()
    await expect(page.getByRole('status')).toHaveText('已撤销排序')
    await expect.poll(names).toEqual([a, b, c])
  })
})

test('incomplete last row, active drag cancellation and order changes from another tab', async ({
  page,
  context,
}, info) => {
  const name = info.project.name + '跨页序'
  const button = buttons(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  await create(page, name)
  await upload(page, 5)
  await cover(page, name).click()
  await button('切换至网格').click()
  const cells = page.locator('.cell')
  const ids = async () => (await details(page, name)).photos.map((p) => p.id)
  const original = await ids()
  const start = await center(cells.first()),
    end = await center(cells.nth(1))
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 5 })
  await expect(page.locator('.orderLifted')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(cells).toHaveCount(5)
  await expect(page.locator('.orderLifted')).toHaveCount(0)
  await expect(button('撤销')).toHaveCount(0)
  expect(await ids()).toEqual(original)
  const other = await context.newPage()
  try {
    await other.goto('/')
    await cover(other, name).click()
    await buttons(other)('切换至网格').click()
    await page.bringToFront()
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, (await center(cells.last())).y, { steps: 8 })
    await page.mouse.up()
    await expect(button('撤销')).toBeVisible()
    await expect(cells.last()).toHaveAttribute('aria-current', 'true')
    expect((await ids()).at(-1)).toBe(original[0])
    const otherCells = other.locator('.cell')
    await expect(otherCells.last()).toHaveAttribute('aria-current', 'true')
    await other.bringToFront()
    await dragBetween(other, otherCells.nth(1), otherCells.first())
    await expect(buttons(other)('撤销')).toBeVisible()
    await expect(button('撤销')).toHaveCount(0)
    expect(await ids()).toEqual([original[2], original[1], original[3], original[4], original[0]])
  } finally {
    await other.close()
  }
})

test('repeated title clicks keep private dialogs open without selecting text or losing focus', async ({
  page,
  hasTouch,
}) => {
  await login(page)
  const button = buttons(page)
  const title = page.locator('header .word')
  const { x, y } = await center(title)
  for (const label of ['输入四位码', '隐藏私密相册']) {
    await page.mouse.click(x, y, { clickCount: 6 })
    const modal = page.getByRole('dialog', { name: label })
    await expect(modal).toBeVisible()
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
    if (hasTouch) await page.touchscreen.tap(x, y)
    await page.mouse.click(3, 3)
    await expect(modal).toBeVisible()
    await modal.getByRole('heading').click({ clickCount: 3, position: { x: 12, y: 10 } })
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
    if (label === '输入四位码') {
      const field = modal.getByLabel('四位码', { exact: true })
      if (hasTouch) {
        await expect(modal).toBeFocused()
        await field.tap()
      }
      await expect(field).toBeFocused()
      await page.keyboard.type('01')
      await expect(field).toHaveValue('01')
      await button('关闭').click()
      await expect(modal).toHaveCount(0)
      await unlock(page)
    } else {
      await page.keyboard.press('Escape')
      await expect(modal).toHaveCount(0)
    }
  }
  await button('个人中心').click()
  await page.mouse.click(3, 3)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
