import { test, expect, webkit, devices, type Page } from '@playwright/test'
import { login, create, cover, note, drag, loaded, unlock } from './browser.js'
import { fixture } from './support.js'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'

test('independent desktop and mobile sessions sync four originals and both note levels in both directions', async ({
  page,
  baseURL,
}) => {
  const portrait = process.env.STACK_TEST_PORTRAIT,
    landscape = process.env.STACK_TEST_LANDSCAPE
  test.skip(
    !portrait || !landscape || !process.env.STACK_CROSS,
    'Requires mobile WebKit and two real HEIC files',
  )
  test.setTimeout(190_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const mobile = await webkit.launch({ channel: undefined })
  const phone = await mobile.newPage({ ...devices['iPhone 14'], baseURL })
  try {
    await Promise.all([login(page), login(phone)])
    for (const [n, sender, receiver, heic] of [
      [0, page, phone, landscape!],
      [1, phone, page, portrait!],
    ] as const) {
      const name = n ? '花市' : '早茶'
      if (n) {
        await unlock(sender)
        await unlock(receiver)
      }
      await create(sender, name, '十一月', n ? '私密' : undefined)
      const formats = ['JPEG', 'PNG', 'WebP', 'HEIC']
      const bytes = [
        await fixture('jpeg', 900, 600, 6),
        await fixture('png', 600, 900),
        await fixture('webp', 900, 600),
        readFileSync(heic),
      ]
      const { autoOrient } = await sharp(heic).metadata()
      const dims = [
        [600, 900],
        [600, 900],
        [900, 600],
        [autoOrient.width, autoOrient.height],
      ]
      await sender.locator('input[type=file]').setInputFiles(
        bytes.map((buffer, i) => ({
          name: '原件.' + formats[i].toLowerCase(),
          mimeType: 'image/' + formats[i].toLowerCase(),
          buffer,
        })),
      )
      await sender.getByRole('button', { name: '完成' }).click()
      await cover(sender, name).click()
      await note(sender, '二级备注', '相册')
      await sender.locator('.swap').click()
      const positions: number[] = []
      for (let i = 0; i < 4; i++) {
        await sender.locator('.cell').nth(i).click()
        await loaded(sender.locator('.current img'))
        await note(sender, '第' + i + '张原图')
        await sender.locator('.reframe').click()
        const frame = sender.locator('.cropFrame')
        const vertical = dims[i][0] < dims[i][1]
        await drag(sender, frame, vertical ? 0 : 40, vertical ? -45 : 0)
        positions.push(Number(await frame.getAttribute('data-position')))
        expect(positions[i]).not.toEqual(0.5)
        await sender.locator('.keep').click()
        await expect(sender.locator('.viewer')).toHaveCount(0)
      }
      await receiver.bringToFront()
      if (n) {
        await receiver.reload()
        await expect(cover(receiver, name)).toHaveCount(0)
        await unlock(receiver)
      } else await receiver.reload()
      await cover(receiver, name).click()
      await expect(receiver.locator('.album-note')).toHaveText('二级备注')
      await receiver.locator('.swap').click()
      for (let i = 0; i < 4; i++) {
        const cell = receiver.locator('.cell').nth(i)
        await cell.scrollIntoViewIfNeeded()
        await loaded(cell.locator('img'))
        const pos = await cell
          .locator('img')
          .evaluate((e: HTMLImageElement) => parseFloat(e.style.objectPosition) / 100)
        expect(pos).toBeCloseTo(positions[i], 4)
        await cell.click()
        await checkFull(receiver, dims[i], i, formats[i])
        await receiver.locator('.fold').click()
        await expect(receiver.locator('.viewer')).toHaveCount(0)
      }
      for (const tab of [sender, receiver]) {
        await tab.locator('.return').click()
        await expect(cover(tab, name)).toContainText('4 张')
      }
    }
  } finally {
    await mobile.close()
  }
})

async function checkFull(target: Page, dims: number[], i: number, format: string) {
  const img = target.locator('.current img')
  await loaded(img)
  const rect = (await img.boundingBox())!
  expect(rect.width / rect.height).toBeCloseTo(dims[0] / dims[1], 2)
  await expect(img).toHaveJSProperty('naturalWidth', dims[0])
  await expect(img).toHaveJSProperty('naturalHeight', dims[1])
  await expect(target.locator('.memo')).toHaveText('第' + i + '张原图')
  await target.locator('.info').click()
  await expect(target.locator('.metadata')).toContainText(format)
  await expect(target.locator('.metadata')).toContainText(dims[0] + ' × ' + dims[1])
}
