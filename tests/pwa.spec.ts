import { test, expect, chromium } from '@playwright/test'
import { login, create, cover, upload, loaded } from './browser.js'

test('installable shell, real image menu and static-only service worker', async ({
  page,
  browserName,
}, info) => {
  await login(page)
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  expect(manifest.name).toBe('stack')
  expect(manifest.display).toBe('standalone')
  await expect(page).toHaveTitle('stack')
  await expect(page.locator('link[rel=icon]')).toHaveAttribute('href', '/stack.svg')
  await expect(page.locator('header img')).toHaveAttribute('src', '/stack.svg')
  const dimensions = await page.evaluate(
    async (paths: string[]) => {
      return Promise.all(
        paths.map(async (path) => {
          const img = new Image()
          img.src = path
          await img.decode()
          return [img.naturalWidth, img.naturalHeight]
        }),
      )
    },
    ['/apple-touch-icon.png', ...manifest.icons.map((i: { src: string }) => i.src)],
  )
  expect(dimensions).toEqual([
    [180, 180],
    [192, 192],
    [512, 512],
  ])
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.reload()
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toContain('/sw.js')
  if (browserName === 'chromium') {
    // Installation is disabled in the default ephemeral, incognito browser context.
    const profile = await chromium.launchPersistentContext('', { channel: info.project.use.channel })
    try {
      const regular = await profile.newPage()
      await regular.goto(page.url())
      await regular.evaluate(async () => {
        await navigator.serviceWorker.ready
      })
      const cdp = await profile.newCDPSession(regular)
      const app = await cdp.send('Page.getAppManifest')
      expect(app.errors).toEqual([])
      const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
      expect(installabilityErrors).toEqual([])
    } finally {
      await profile.close()
    }
  }
  const name = '山中' + info.project.name
  await create(page, name)
  await upload(page, 1)
  await cover(page, name).click()
  await page.locator('.deck').click()
  const img = page.locator('.current img')
  await loaded(img)
  expect(await img.evaluate((el) => el.tagName)).toBe('IMG')
  if (browserName === 'chromium') {
    await page.evaluate(() => {
      document.addEventListener(
        'contextmenu',
        (e) => {
          document.documentElement.dataset.menu = String(
            e.isTrusted && !e.defaultPrevented && e.target instanceof HTMLImageElement,
          )
        },
        { once: true },
      )
    })
    await img.click({ button: 'right' })
    await expect(page.locator('html')).toHaveAttribute('data-menu', 'true')
  } else {
    expect(
      await img.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-touch-callout')),
    ).not.toBe('none')
  }
  const entries = await page.evaluate(async () => {
    const keys = await caches.keys()
    return (
      await Promise.all(
        keys.map(async (key) =>
          (await (await caches.open(key)).keys()).map((r) => new URL(r.url).pathname),
        ),
      )
    ).flat()
  })
  expect(entries.length).toBeGreaterThan(0)
  expect(entries.every((path) => /^\/assets\/.+\.(js|css)$/.test(path))).toBeTruthy()
})
