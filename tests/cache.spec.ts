import { test, expect, type Page } from '@playwright/test'
import { login, unlock, create, upload, cover, drag, loaded, note } from './browser.js'

async function cache(page: Page, id: string, operation: 'read' | 'clear' | 'damage' = 'read') {
  return page.evaluate(
    async ({ id, operation }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('stack')
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      const result = await new Promise<{
        copies: number
        length: number
        iv: number
        prefix: number[]
        keys: string[]
      }>((resolve, reject) => {
        const transaction = db.transaction(['originals', 'usage'], 'readwrite')
        const store = transaction.objectStore('originals')
        const request = store.getAllKeys()
        let result: { copies: number; length: number; iv: number; prefix: number[]; keys: string[] }
        request.onsuccess = () => {
          const keys = request.result.map(String)
          const matching = keys.filter((key) => key.startsWith(id + '.'))
          const record = store.get(matching[0])
          record.onsuccess = () => {
            const entry = record.result
            result = {
              copies: matching.length,
              length: entry.data.byteLength,
              iv: entry.iv.length,
              prefix: [...new Uint8Array(entry.data, 0, 4)],
              keys,
            }
            if (operation === 'clear') {
              store.clear()
              transaction.objectStore('usage').clear()
            }
            if (operation === 'damage') {
              new Uint8Array(entry.data)[0] ^= 1
              store.put(entry, matching[0])
            }
          }
        }
        transaction.oncomplete = () => resolve(result)
        transaction.onabort = () => reject(transaction.error)
      })
      db.close()
      return result
    },
    { id, operation },
  )
}
async function hiddenOnReload(page: Page, name: string, isPrivate: boolean) {
  await page.reload()
  await expect(page.locator('header .word')).toBeVisible()
  if (isPrivate) {
    await expect(cover(page, name)).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText('隐形日记')
    await unlock(page)
  }
  await loaded(cover(page, name).locator('img'))
}

for (const isPrivate of [false, true]) {
  test(
    (isPrivate ? 'private' : 'normal') + ' cache across views, reload, damage and eviction',
    async ({ page }, info) => {
      test.setTimeout(130_000)
      const name = (isPrivate ? '青石' : '燕子') + info.project.name
      const downloads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/original?v=')) downloads.push(request.url())
      })
      await login(page)
      if (isPrivate) await unlock(page)
      const created = page.waitForResponse(
        (r) => r.url().endsWith('/api/albums') && r.request().method() === 'POST',
      )
      await create(page, name, isPrivate ? '隐形日记' : '月光', isPrivate ? '私密' : undefined)
      const albumId = (await (await created).json()).id
      const uploaded = page.waitForResponse((r) => r.url().endsWith(albumId + '/photos'))
      await upload(page, 3)
      const photo = await (await uploaded).json()
      const count = () => downloads.filter((s) => s.includes(photo.id)).length
      await loaded(cover(page, name).locator('img'))
      await cover(page, name).click()
      await loaded(page.locator('.print img').first())
      await note(page, '帽子和围巾')
      await page.locator('.deck').click()
      await loaded(page.locator('.current img'))
      await loaded(page.locator('.thumb img').first())
      await page.locator('.current img').hover()
      if (info.project.name === 'webkit') await page.locator('.current img').dblclick()
      else await page.mouse.wheel(0, -420)
      await expect(page.locator('.window')).toHaveAttribute('data-zoomed', 'true')
      const prior = await page.locator('.current .image').evaluate((e) => e.style.transform)
      await drag(page, page.locator('.window'), 45, 50)
      expect(await page.locator('.current .image').evaluate((e) => e.style.transform)).not.toBe(prior)
      await page.locator('.reframe').click()
      await drag(page, page.locator('.cropFrame'), 0, -70)
      const draft = Number(await page.locator('.cropFrame').getAttribute('data-position'))
      expect(draft).toBeGreaterThan(0.5)
      await page.locator('.keep').click()
      await expect(page.locator('.viewer')).toHaveCount(0)
      await page.locator('.swap').click()
      await page.locator('.cell').first().click()
      const image = page.locator('.current img')
      await loaded(image)
      await expect(image).toHaveJSProperty('naturalHeight', 800)
      await expect(image).toHaveJSProperty('naturalWidth', 500)
      await expect(page.locator('.window')).toHaveAttribute('data-zoomed', 'false')
      await page.locator('.reframe').click()
      await page.locator('.centerCrop').click()
      await expect(page.locator('.cropFrame')).toHaveAttribute('data-position', '0.5')
      await page.locator('.cancelCrop').click()
      await page.locator('.fold').click()
      await page.locator('.return').click()
      await loaded(cover(page, name).locator('img'))
      const pos = await cover(page, name)
        .locator('img')
        .evaluate((e: HTMLImageElement) => parseFloat(e.style.objectPosition))
      expect(pos).toBeCloseTo(draft * 100, 2)
      expect(count()).toBe(1)
      const stored = await cache(page, photo.id)
      expect(stored.copies).toBe(1)
      expect(stored.length).toBe(photo.bytes + 16)
      expect(stored.iv).toBe(12)
      expect(stored.prefix.slice(0, 2)).not.toEqual([255, 216])
      expect(stored.keys.every((key) => /^[0-9a-f-]{36}\.[0-9a-f-]{36}$/.test(key))).toBeTruthy()
      const leaked = await page.evaluate(async () => {
        const all = await caches.keys()
        const urls = (
          await Promise.all(
            all.map(async (key) => (await (await caches.open(key)).keys()).map((r) => r.url)),
          )
        ).flat()
        return {
          storage: [Object.keys(localStorage), Object.keys(sessionStorage)],
          api: urls.filter((url) => url.includes('/api/')),
        }
      })
      expect(leaked).toEqual({ storage: [[], []], api: [] })
      await hiddenOnReload(page, name, isPrivate)
      expect(count()).toBe(1)
      await cache(page, photo.id, 'damage')
      await hiddenOnReload(page, name, isPrivate)
      expect(count()).toBe(2)
      await cache(page, photo.id, 'clear')
      await hiddenOnReload(page, name, isPrivate)
      expect(count()).toBe(3)
      await cover(page, name).click()
      await expect(page.locator('.photo-note')).toHaveText('帽子和围巾')
      await page.locator('.deck').click()
      await page.locator('.reframe').click()
      expect(Number(await page.locator('.cropFrame').getAttribute('data-position'))).toBeCloseTo(
        draft,
        5,
      )
      expect(count()).toBe(3)
    },
  )
}

test('a new tab, pagehide, old URLs, offline unlock and history stay locked', async ({
  page,
  context,
}, info) => {
  const name = '雪景' + info.project.name
  await login(page)
  await unlock(page)
  await create(page, name, '不外传', '私密')
  const result = page.waitForResponse((r) => r.url().endsWith('/photos'))
  await upload(page, 1)
  const photo = await (await result).json()
  await cover(page, name).click()
  await page.locator('.deck').click()
  const img = page.locator('.current img')
  await loaded(img)
  const url = await img.getAttribute('src')
  const sibling = await context.newPage()
  await sibling.goto('/')
  await expect(sibling.locator('header .word')).toBeVisible()
  await expect(cover(sibling, name)).toHaveCount(0)
  const old = await sibling.request.get('/api/photos/' + photo.id + '/original?v=' + photo.version)
  expect(old.status()).toBe(404)
  await page.bringToFront()
  await expect(page.locator('.viewer')).toBeVisible()
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })),
  )
  await expect(page.locator('.viewer,.deck,.strip')).toHaveCount(0)
  expect(
    await page.evaluate(
      async (url) =>
        new Promise((resolve) => {
          const image = new Image()
          image.onload = () => resolve(true)
          image.onerror = () => resolve(false)
          image.src = url!
        }),
      url,
    ),
  ).toBe(false)
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  )
  await expect(page.locator('header .word')).toBeVisible()
  await expect(cover(page, name)).toHaveCount(0)
  await expect(page.getByLabel('四位码', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await page.getByLabel('四位码', { exact: true }).fill('0246')
  await expect(page.locator('.modal .error')).toBeVisible()
  await expect(cover(page, name)).toHaveCount(0)
  await context.setOffline(false)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL('/')
  await unlock(page)
  await expect(cover(page, name)).toHaveCount(1)
  await page.goto('/health')
  await page.goBack()
  await expect(page.locator('header .word')).toBeVisible()
  await expect(page).toHaveURL('/')
  await expect(cover(page, name)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await unlock(page)
  await expect(cover(page, name)).toHaveCount(1)
  await page.close()
  const fresh = await context.newPage()
  await fresh.goto('/')
  await expect(fresh.locator('header .word')).toBeVisible()
  await expect(cover(fresh, name)).toHaveCount(0)
})
