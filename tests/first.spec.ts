import { test, expect } from '@playwright/test'
import { setup, fixture } from './support.js'
import { login, cover, loaded, unlock } from './browser.js'

test('first drop keeps its files through creation and cannot change the selected album', async ({
  browser,
}) => {
  const { app, url, cleanup } = await setup(true)
  const page = await browser.newPage({ baseURL: url })
  try {
    await login(page)
    await expect(page.locator('.first')).toBeVisible()
    const source = (await fixture('png')).toString('base64')
    await page.evaluate((encoded) => {
      const data = new DataTransfer()
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
      for (let n = 0; n < 2; n++)
        data.items.add(new File([bytes], 'spring-' + n + '.png', { type: 'image/png' }))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, cancelable: true }))
    }, source)
    await page.getByRole('dialog').getByRole('button', { name: '新建相册' }).click()
    await expect(page.locator('.typeSwitch')).toHaveCount(0)
    await page.getByLabel('相册名称').fill('春分')
    await page.getByRole('button', { name: '创建相册' }).click()
    await page.getByRole('button', { name: '完成' }).click()
    await expect(cover(page, '春分')).toContainText('2 张')
    await unlock(page)
    await cover(page, '春分').click()
    await page.getByLabel('上传到当前相册').click()
    await expect(page.locator('.modal')).toContainText('上传到「春分」')
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'third.jpeg', mimeType: 'image/jpeg', buffer: await fixture() })
    await page.getByRole('button', { name: '完成' }).click()
    await expect(page.locator('.number')).toHaveText('1 / 3')
    const link = page.url()
    await page.reload()
    await expect(page.locator('.number')).toHaveText('1 / 3')
    await expect(page).toHaveURL(link)
    await page.locator('.return').click()
    await loaded(cover(page, '春分').locator('img'))
    await expect(cover(page, '春分')).toContainText('3 张')
  } finally {
    await page.close()
    await app.close()
    cleanup()
  }
})
