import { expect, test } from '@playwright/test'
import { cover, create, login, unlock, deckSettled } from './browser.js'
import sharp from 'sharp'

test('scroll a private HEIC grid, turn several cards and reuse originals', async ({
  page,
  browserName,
}, info) => {
  const portrait = process.env.STACK_TEST_PORTRAIT
  const landscape = process.env.STACK_TEST_LANDSCAPE
  test.skip(!portrait || !landscape, 'Requires two real iPhone HEIC files')
  test.setTimeout(200_000)
  const name = '山与海' + info.project.name
  const dims = await Promise.all(
    [portrait!, landscape!].map(async (file) => (await sharp(file).metadata()).autoOrient),
  )
  const layout = browserName === 'webkit' ? { width: 390, height: 720 } : { width: 1024, height: 620 }
  await page.setViewportSize(layout)
  await login(page)
  await unlock(page)
  await create(page, name, '沿途', '私密')
  const ids: string[] = []
  const downloads: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.endsWith('/original')) downloads.push(path.split('/')[3])
  })
  const paths = Array.from({ length: 10 }, (_, i) => (i % 2 ? landscape! : portrait!))
  const responses: Promise<{ id: string }>[] = []
  page.on('response', (response) => {
    if (response.url().endsWith('/photos') && response.request().method() === 'POST' && response.ok())
      responses.push(response.json())
  })
  await page.locator('input[type=file]').setInputFiles(paths)
  await page.getByRole('button', { name: '完成' }).click({ timeout: 50000 })
  for (const result of await Promise.all(responses)) ids.push(result.id)
  expect(ids.length).toBe(10)
  expect(new Set(ids).size).toBe(10)
  await cover(page, name).click()
  for (const i of [0, 1, 2, 3]) {
    await expect(page.locator('.number')).toHaveText(i + 1 + ' / 10')
    const front = page.locator('.deck .print').first()
    await expect(front).toHaveAttribute('data-photo', ids[i])
    await expect(front.locator('img')).toHaveJSProperty('naturalWidth', dims[i % 2].width, {
      timeout: 50000,
    })
    if (i < 3) {
      await deckSettled(page.locator('.deck'))
      await page.keyboard.press('ArrowRight')
    }
  }
  await page.locator('.swap').click()
  const last = page.locator('.cell').last()
  await last.scrollIntoViewIfNeeded()
  const scroll = await page.evaluate(() => window.scrollY)
  expect(scroll).toBeGreaterThan(0)
  await expect(last.locator('img')).toHaveJSProperty('naturalWidth', dims[1].width, { timeout: 60000 })
  await last.click()
  await expect(page.locator('.sheet-count')).toHaveText('10 / 10')
  const img = page.locator('.current img')
  await expect(img).toHaveJSProperty('naturalHeight', dims[1].height)
  if (browserName === 'chromium') {
    await page.evaluate(() => {
      document.addEventListener(
        'contextmenu',
        (e) => {
          document.documentElement.dataset.heicMenu = String(
            e.isTrusted && !e.defaultPrevented && e.target instanceof HTMLImageElement,
          )
        },
        { once: true },
      )
    })
    await img.click({ button: 'right' })
    await expect(page.locator('html')).toHaveAttribute('data-heic-menu', 'true')
  }
  await page.locator('.fold').click()
  await expect(page.locator('.viewer')).toHaveCount(0)
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - scroll)).toBeLessThan(2)
  await page.locator('.cell').first().scrollIntoViewIfNeeded()
  await expect(page.locator('.cell').first().locator('img')).toHaveJSProperty(
    'naturalWidth',
    dims[0].width,
    { timeout: 60000 },
  )
  for (const id of [ids[0], ids[1], ids[2], ids[3], ids[9]])
    expect(downloads.filter((value) => value === id)).toHaveLength(1)
})
