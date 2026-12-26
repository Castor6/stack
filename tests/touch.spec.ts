import { test, expect, type Locator } from '@playwright/test'
import { login, create, upload, cover, loaded, deckSettled } from './browser.js'

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
test('multi-touch pinch, pan, swipe, wrap and dismiss', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Chromium CDP delivers multi-touch sequences')
  const name = '旅行' + info.project.name
  const cdp = await page.context().newCDPSession(page)
  type Touch = { x: number; y: number; id: number }
  async function send(type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Touch[]) {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  }
  async function center(el: Locator) {
    const box = (await el.boundingBox())!
    return { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  async function swipe(el: Locator, dx: number, dy: number) {
    const p = await center(el)
    await send('touchStart', [p])
    for (let i = 1; i <= 8; i++)
      await send('touchMove', [{ id: 1, x: p.x + (dx * i) / 8, y: p.y + (dy * i) / 8 }])
    await send('touchEnd', [])
  }
  await login(page)
  await create(page, name)
  await upload(page)
  await cover(page, name).tap()
  const deck = page.locator('.deck')
  await loaded(page.locator('.print img').first())
  await swipe(deck, 130, 0)
  await expect(page.locator('.number')).toHaveText('4 / 4')
  await deckSettled(deck)
  await swipe(deck, -135, 12)
  await expect(page.locator('.number')).toHaveText('1 / 4')
  await deckSettled(deck)
  await deck.tap()
  const window = page.locator('.window')
  await loaded(page.locator('.current img'))
  await page.locator('.sheet').evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished))
  })
  const p = await center(window)
  // A swipe starting at the screen edge belongs to the OS, even over a photo.
  for (const x of [8, 382]) {
    await send('touchStart', [{ ...p, x }])
    for (let i = 1; i <= 8; i++) await send('touchMove', [{ ...p, x: x + (x === 8 ? 15 : -15) * i }])
    await send('touchEnd', [])
    await expect(page.locator('.sheet-count')).toHaveText('1 / 4')
  }
  async function pinch(from: number, to: number) {
    const points = (d: number) => [
      { id: 1, x: p.x - d, y: p.y },
      { id: 2, x: p.x + d, y: p.y },
    ]
    await send('touchStart', points(from))
    for (let i = 1; i <= 8; i++) await send('touchMove', points(from + ((to - from) * i) / 8))
    await send('touchEnd', [])
  }
  await pinch(32, 95)
  await expect(window).toHaveAttribute('data-zoomed', 'true')
  const image = page.locator('.current .image')
  const before = await image.getAttribute('style')
  await swipe(window, 80, 120)
  await expect(page.locator('.sheet-count')).toHaveText('1 / 4')
  expect(await image.getAttribute('style')).not.toEqual(before)
  await pinch(115, 24)
  await expect(window).toHaveAttribute('data-zoomed', 'false')
  await swipe(window, -130, 0)
  await expect(page.locator('.sheet-count')).toHaveText('2 / 4')
  await swipe(window, 0, 155)
  await expect(page.locator('.viewer')).toHaveCount(0)
  await expect(page.locator('.number')).toHaveText('2 / 4')
})

test('photo and crop drawers keep controls inside the safe area', async ({
  page,
  browserName,
}, info) => {
  test.skip(browserName !== 'chromium', 'Chromium CDP emulates safe area insets')
  const name = '海岸' + info.project.name
  const cdp = await page.context().newCDPSession(page)
  await login(page)
  await create(page, name)
  await upload(page, 6)
  await cover(page, name).tap()
  await page.locator('.swap').tap()
  await page.locator('.cell').first().tap()
  await loaded(page.locator('.current img'))
  for (const [width, height, top, side, bottom] of [
    [844, 390, 0, 47, 21],
    [390, 844, 47, 0, 34],
    [430, 700, 59, 0, 34],
  ]) {
    await page.setViewportSize({ width, height })
    await cdp.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top, left: side, right: side, bottom },
    })
    await deckSettled(page.locator('.sheet'))
    await expect(page.locator('.veil')).toHaveCSS('backdrop-filter', 'none')
    const sheet = (await page.locator('.sheet').boundingBox())!
    expect(sheet.x).toBe(0)
    expect(sheet.width).toBe(width)
    expect(sheet.y + sheet.height).toBeCloseTo(height, 0)
    if (height > width) {
      const header = (await page.locator('.readerTop .mast').boundingBox())!
      expect(sheet.y).toBeGreaterThanOrEqual(header.y + header.height)
    }
    const strip = (await page.locator('.sheet .strip').boundingBox())!
    expect(strip.y + strip.height).toBeLessThanOrEqual(height - bottom)
    expect(strip.x + strip.width).toBeLessThanOrEqual(width - side)
    await page.locator('.reframe').tap()
    const crop = (await page.locator('.framing').boundingBox())!
    expect(crop.y + crop.height).toBeCloseTo(height, 0)
    const reset = (await page.locator('.centerCrop').boundingBox())!
    expect(reset.y + reset.height).toBeLessThanOrEqual(height - bottom)
    await page.locator('.cancelCrop').tap()
  }
})
