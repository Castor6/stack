import { expect, test } from '@playwright/test'
import { cover, create, login, note, upload } from './browser.js'

test.describe('landscape touch layouts', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('a long album note leaves both toolbar buttons accessible', async ({ page }, info) => {
    const name = info.project.name + '山间小径'
    await login(page)
    await create(page, name, '水面有一层薄雾，山间的小径通向远方。'.repeat(6))
    await upload(page, 2)
    await cover(page, name).tap()
    for (const [width, height] of [
      [568, 320],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height })
      const more = page.locator('.viewTools .readMore')
      const organize = page.getByRole('button', { name: '整理相册' })
      await expect(more).toBeVisible()
      const end = await more.evaluate((el) => el.getBoundingClientRect().x + el.scrollWidth)
      expect(end).toBeLessThanOrEqual((await organize.boundingBox())!.x)
      await organize.tap()
      await expect(page.getByRole('combobox', { name: '操作', exact: true })).toHaveValue('')
      await page.getByRole('button', { name: '关闭', exact: true }).tap()
      await page.getByRole('button', { name: '切换至网格' }).tap()
      await expect(page.locator('.cell')).toHaveCount(2)
      await page.getByRole('button', { name: '切换至叠放' }).tap()
    }
  })
})

for (const mobile of [false, true]) {
  test(`${mobile ? 'mobile' : 'desktop'} reader tools and empty note editors`, async ({
    page,
  }, info) => {
    const { width, height } = mobile ? { width: 390, height: 844 } : { width: 1600, height: 1160 }
    const name = info.project.name + (mobile ? '湖心' : '湖畔')
    await page.setViewportSize({ width, height })
    await login(page)
    await create(page, name, '')
    await upload(page, 6)
    await cover(page, name).click()
    const deck = page.locator('.deck')
    await expect(deck).toBeVisible()
    if (!mobile) {
      for (const [w, h] of [
        [1862, 842],
        [1280, 720],
        [768, info.project.use.hasTouch ? 550 : 500],
        [width, height],
      ]) {
        await page.setViewportSize({ width: w, height: h })
        const bar = (await page.locator('.appBar').boundingBox())!
        const center = (bar.y + bar.height + h) / 2
        for (const column of [deck, page.locator('.entry')]) {
          const box = (await column.boundingBox())!
          expect(Math.abs(box.y + box.height / 2 - center)).toBeLessThan(1)
        }
        const back = (await page.locator('.return').boundingBox())!
        for (const print of await deck.locator('.print').all()) {
          const box = (await print.boundingBox())!
          expect(box.y >= back.y + back.height || box.x >= back.x + back.width).toBe(true)
        }
        await page.locator('.organize').click({ trial: true })
        await page.locator('.swap').click({ trial: true })
        await page.locator('.return').click({ trial: true })
      }
    }

    for (const view of ['网格', '叠放']) {
      const organize = (await page.getByRole('button', { name: '整理相册' }).boundingBox())!
      const swap = page.getByRole('button', { name: '切换至' + view })
      const box = (await swap.boundingBox())!
      const gap = box.x - organize.x - organize.width
      expect(organize.y).toBeCloseTo(box.y, 0)
      expect(organize.x).toBeGreaterThan(width / 2)
      expect(gap).toBeGreaterThanOrEqual(0)
      expect(gap).toBeLessThan(24)
      if (mobile) {
        const edit = (await page.locator('.readerActions .albumNoteEdit').boundingBox())!
        expect(edit.x).toBeLessThan(width / 4)
        expect(edit.y).toBeCloseTo(box.y, 0)
      }
      await swap.click()
    }

    await expect(page.locator('.reader .notePreview')).toHaveCount(0)
    await note(page, '湖边散步', '相册')
    await expect(page.locator('.album-note')).toHaveText('湖边散步')
    await note(page, '', '相册')
    await expect(page.locator('.reader .notePreview')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '编辑照片备注' })).toBeVisible()
    await deck.click()
    const preview = page.locator('.inscription .notePreview')
    const edit = page.locator('.inscription .noteEdit')
    await expect(edit).toBeVisible()
    await expect(preview).toHaveCount(0)
    for (const text of ['小船回港', '']) {
      await edit.click()
      await page.getByLabel('照片备注', { exact: true }).fill(text)
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await expect(page.locator('.modal')).toHaveCount(0)
      await expect(preview).toHaveText(text ? [text] : [])
      await expect(edit).toBeVisible()
    }
    await page.getByRole('button', { name: '收起大图' }).click()
    await expect(page.locator('.viewer')).toHaveCount(0)
    await expect(page.locator('.reader .notePreview')).toHaveCount(0)
  })
}
