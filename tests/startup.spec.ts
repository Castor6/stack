import { expect, test, type Page, type Route } from '@playwright/test'
import { cover, create, login, upload } from './browser.js'

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })

async function hold(page: Page, pattern: string) {
  let capture!: (route: Route) => void
  const request = new Promise<Route>((resolve) => (capture = resolve))
  await page.route(pattern, capture)
  return { request }
}

test('startup waits 200 ms, then hands off from session to albums without intermediate screens', async ({
  page,
}, info) => {
  const name = info.project.name + '开屏'
  await login(page)
  await create(page, name)
  await upload(page, 1)
  const session = await hold(page, '**/api/session')
  const albums = await hold(page, '**/api/albums?summary=1')
  const opening = page.locator('#startup .opening')
  await page.goto('/')
  const auth = await session.request
  await expect(page.locator('.login, .home')).toHaveCount(0)
  // Seek the CSS delay instead of testing wall-clock timing on a busy machine.
  const visibility = await opening.evaluate((el) => {
    const [reveal] = el.getAnimations()
    reveal.pause()
    return [199, 200].map((ms) => {
      reveal.currentTime = ms
      return getComputedStyle(el).visibility
    })
  })
  expect(visibility).toEqual(['hidden', 'visible'])
  await auth.continue()
  const summary = await albums.request
  await expect(opening).toBeVisible()
  await expect(opening.locator('.prints')).toHaveCSS('animation-name', 'floatPrints')
  await expect(opening.locator('i')).toHaveCount(3)
  await expect(page.locator('.login, .home')).toHaveCount(0)
  await summary.continue()
  await expect(cover(page, name)).toBeVisible()
  await expect(page.locator('#startup')).toBeHidden()
  await page.unrouteAll()

  await cover(page, name).click()
  await expect(page.locator('.deck')).toBeVisible()
  const detail = await hold(page, '**/api/albums/*')
  await page.reload()
  const album = await detail.request
  await expect(opening).toBeVisible()
  await expect(page.locator('.home')).toHaveCount(0)
  await album.continue()
  await expect(page.locator('.deck')).toBeVisible()
  await expect(opening).toBeHidden()
})

test('a failed first request offers a retry and only a successful empty list shows the first album prompt', async ({
  page,
}) => {
  await login(page)
  const summary = '**/api/albums?summary=1'
  await page.route(summary, (route) => route.fulfill({ status: 503 }), { times: 1 })
  await page.reload()
  await expect(page.locator('.retry')).toBeVisible()
  await expect(page.locator('.first')).toHaveCount(0)
  const retry = await hold(page, summary)
  await page.locator('.retry').click()
  const request = await retry.request
  await expect(page.locator('.first')).toHaveCount(0)
  await request.fulfill({ json: { albums: [], normalCount: 0, privateCount: 0 } })
  await expect(page.locator('.first')).toBeVisible()
  await expect(page.locator('.retry')).toHaveCount(0)
})

test('the startup screen works before application assets load and respects reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const script = await hold(page, '**/assets/*.js')
  const styles = await hold(page, '**/assets/*.css')
  await page.goto('/', { waitUntil: 'commit' })
  const opening = page.locator('#startup .opening')
  await expect(opening).toBeVisible()
  await expect(opening.locator('.prints')).toHaveCSS('animation-name', 'none')
  await expect(opening.locator('i').first()).toHaveCSS('animation-name', 'none')
  await (await script.request).continue()
  await expect(page.locator('link[data-app-style]')).toHaveAttribute('rel', 'stylesheet')
  await expect(opening).toBeVisible()
  await expect(page.locator('.login')).toHaveCount(0)
  await (await styles.request).abort()
  await expect(page.getByRole('status')).toContainText('加载失败')
  await page.unrouteAll()
  await page.getByRole('link', { name: '重新加载' }).click()
  await expect(page.getByLabel('账号')).toBeVisible()
  await expect(opening).toBeHidden()
})
