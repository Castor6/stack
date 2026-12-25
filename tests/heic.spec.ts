import { test, expect } from '@playwright/test'
import { login, create, loaded, drag, cover, note } from './browser.js'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'

const portrait = process.env.STACK_TEST_PORTRAIT,
  landscape = process.env.STACK_TEST_LANDSCAPE
test('two external iPhone HEIC originals, orientation, full view, crop, zoom, menu and reuse', async ({
  page,
}, testInfo) => {
  test.skip(
    !portrait || !landscape,
    'Set STACK_TEST_PORTRAIT and STACK_TEST_LANDSCAPE to two iPhone HEIC files',
  )
  test.setTimeout(140_000)
  const files = [portrait!, landscape!]
  const metadata = await Promise.all(files.map((f) => sharp(f).metadata()))
  for (const m of metadata) {
    expect(m.compression).toBe('hevc')
    expect(m.exif?.includes('iPhone')).toBeTruthy()
  }
  expect(metadata[0].autoOrient.width).toBeLessThan(metadata[0].autoOrient.height)
  expect(metadata[1].autoOrient.width).toBeGreaterThan(metadata[1].autoOrient.height)
  const requests: string[] = []
  page.on('pageerror', (e) => console.error(e))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text())
  })
  page.on('request', (r) => {
    if (r.url().includes('/original?')) requests.push(r.url())
  })
  const name = '原片' + testInfo.project.name
  await login(page)
  await create(page, name)
  await page.locator('input[type=file]').setInputFiles(files)
  await page.getByRole('button', { name: '完成' }).click()
  await loaded(cover(page, name).locator('img'))
  await cover(page, name).click()
  await expect(page.locator('.deck .print img')).toHaveCount(2, { timeout: 30_000 })
  for (const i of [0, 1]) {
    const { width, height } = metadata[i].autoOrient
    if (i === 1) {
      await page.locator('.swap').click()
      await page.locator('.cell').nth(1).click()
    } else await page.locator('.deck').click()
    const img = page.locator('.current img')
    await loaded(img)
    await expect(img).toHaveJSProperty('naturalWidth', width)
    await expect(img).toHaveJSProperty('naturalHeight', height)
    await page.locator('.info').click()
    await expect(page.locator('.metadata')).toContainText('HEIC')
    await expect(page.locator('.metadata')).toContainText(width + ' × ' + height)
    await img.hover()
    if (testInfo.project.name === 'webkit') await img.dblclick()
    else await page.mouse.wheel(0, -520)
    await expect(page.locator('.window')).toHaveAttribute('data-zoomed', 'true')
    const menu = await img.evaluate((el) =>
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    )
    expect(menu).toBe(true)
    await page.locator('.reframe').click()
    const frame = page.locator('.cropFrame')
    await drag(page, frame, i ? 60 : 0, i ? 0 : -60)
    await expect(frame).not.toHaveAttribute('data-position', '0.5')
    await page.locator('.keep').click()
    await expect(page.locator('.viewer')).toHaveCount(0)
    if (i === 0) await note(page, '竖图')
  }
  await page.locator('.swap').click()
  await expect(page.locator('.number')).toContainText('2 / 2')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.number')).toContainText('1 / 2')
  const url = page.url()
  await page.reload()
  await expect(page).toHaveURL(url)
  await expect(page.locator('.number')).toContainText('1 / 2')
  await expect(page.locator('.deck img')).toHaveCount(2, { timeout: 30000 })
  await expect(page.locator('.photo-note')).toHaveText('竖图')
  const summaries = await (await page.request.get('/api/albums')).json()
  const details = await (
    await page.request.get('/api/albums/' + summaries.find((a: { name: string }) => a.name === name).id)
  ).json()
  const current = requests.filter((url) =>
    details.photos.some((p: { id: string }) => url.includes(p.id)),
  )
  expect(current).toHaveLength(2)
  expect(new Set(current).size).toBe(2)
  for (const i of [0, 1]) {
    const original = await page.request.get(current[i])
    expect(original.headers()['content-type']).toMatch(/^image\/heic/)
    expect((await original.body()).equals(readFileSync(files[i]))).toBeTruthy()
  }
})
