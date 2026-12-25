import { test, expect, type Page } from '@playwright/test'
import type { Album, AlbumView } from '../shared/model.js'
import { login, create, upload, cover, loaded, unlock } from './browser.js'
import { account } from './support.js'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const path = (page: Page) => new URL(page.url()).pathname + new URL(page.url()).search
const at = (page: Page, wanted: string) => expect.poll(() => path(page)).toBe(wanted)
const scroll = (page: Page) => page.evaluate(() => window.scrollY)

test('history restores grid, viewer, crop, profile, scroll position and the last viewed photo', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 768 })
  const name = info.project.name + '回廊' + info.repeatEachIndex
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await login(page)
  await create(page, name)
  await upload(page, 14)
  for (let i = 0; i < 6; i++) {
    await create(page, info.project.name + '背景' + i)
    await button(page, '关闭').click()
  }
  const albums: Album[] = await (await page.request.get('/api/albums')).json()
  const { id } = albums.find((a) => a.name === name)!
  const album: AlbumView = await (await page.request.get('/api/albums/' + id)).json()
  const route = '/album/' + id,
    grid = route + '?view=grid'
  await cover(page, name).scrollIntoViewIfNeeded()
  const homeY = await scroll(page)
  expect(homeY).toBeGreaterThan(0)
  await cover(page, name).click()
  await at(page, route)
  await expect(page.locator('.return')).toHaveText('')
  await expect(page.locator('.deck')).toBeVisible()
  await button(page, '切换至网格').click()
  await at(page, grid)
  await button(page, '切换至叠放').click()
  await button(page, '切换至网格').click()
  const last = page.locator('.cell').last()
  await last.scrollIntoViewIfNeeded()
  const gridY = await scroll(page)
  expect(gridY).toBeGreaterThan(0)
  await expect.poll(() => page.evaluate(() => history.state.page.y)).toBe(gridY)
  await page.goBack()
  await at(page, '/')
  await expect(cover(page, name)).toBeInViewport()
  await page.goForward()
  await at(page, grid)
  await expect.poll(async () => Math.abs((await scroll(page)) - gridY)).toBeLessThan(3)
  await expect(last).toBeInViewport()
  await last.click()
  await at(page, route + '/photo/' + album.photos[13].id + '?view=grid')
  await page.locator('.reframe').click()
  await expect(page.locator('.framing')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.framing')).toHaveCount(0)
  await expect(page.locator('.viewer')).toBeVisible()
  await page.goBack()
  await at(page, grid)
  await expect(last).toHaveAttribute('aria-current', 'true')
  await expect.poll(async () => Math.abs((await scroll(page)) - gridY)).toBeLessThan(3)
  await page.goForward()
  await expect(page.locator('.sheet-count')).toHaveText('14 / 14')
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft')
  const address = route + '/photo/' + album.photos[3].id + '?view=grid'
  await at(page, address)
  await expect(page.locator('.sheet-count')).toHaveText('4 / 14')
  await page.goBack()
  await at(page, grid)
  await expect(page.locator('.cell').nth(3)).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('.cell').nth(3)).toBeInViewport()
  await page.goBack()
  await at(page, '/')
  await expect(cover(page, name)).toBeInViewport()
  await expect.poll(async () => Math.abs((await scroll(page)) - homeY)).toBeLessThan(3)
  await page.goForward()
  await at(page, grid)
  await expect(page.locator('.cell').nth(3)).toHaveAttribute('aria-current', 'true')
  await page.goForward()
  await at(page, address)
  await page.reload()
  await expect(page.locator('.sheet-count')).toHaveText('4 / 14')
  await button(page, '收起大图').click()
  await at(page, grid)
  await button(page, '整理相册').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await at(page, grid)
  await button(page, '个人中心').click()
  await expect(page.locator('.accountMenu button')).toHaveText(['最近删除', '修改账密', '退出登录'])
  const profile = page.getByRole('dialog', { name: '个人中心' })
  for (const name of ['最近删除', '修改账密']) {
    await button(page, name).click()
    const child = page.getByRole('dialog', { name })
    await expect(child.getByRole('heading')).toHaveText(name)
    if (name === '修改账密') {
      await page.getByLabel('当前登录密码', { exact: true }).fill('unsaved-password')
      await page.getByLabel('新账号', { exact: true }).fill('unsaved-name')
      expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('unsaved-')
    }
    await button(page, '返回个人中心').click()
    await expect(profile).toBeVisible()
    // The browser finishes the same-URL history traversal after the dialog changes.
    await expect.poll(() => page.evaluate(() => history.state.page.dialog)).toBe('profile')
    await page.goForward()
    await expect(child).toBeVisible()
    if (name === '修改账密') {
      await expect(page.getByLabel('当前登录密码', { exact: true })).toHaveValue('')
      await expect(page.getByLabel('新账号', { exact: true })).toHaveValue('')
    }
    await page.goBack()
    await expect(profile).toBeVisible()
  }
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await at(page, grid)
  await button(page, '返回全部相册').click()
  await at(page, '/')
  expect(errors).toEqual([])
})

test('private settings require private access and return through the profile', async ({
  page,
  context,
}) => {
  await login(page)
  const profile = page.getByRole('dialog', { name: '个人中心' })
  const entry = button(page, '私密设置')
  const settings = page.getByRole('dialog', { name: '私密设置' })
  await button(page, '个人中心').click()
  await expect(profile).toBeVisible()
  await expect(entry).toHaveCount(0)
  await expect(profile).not.toContainText('私密')
  await button(page, '个人中心').click()
  await unlock(page)
  await button(page, '个人中心').click()
  await expect(profile.locator('.accountMenu button')).toHaveText([
    '私密设置',
    '最近删除',
    '修改账密',
    '退出登录',
  ])
  await entry.click()
  await at(page, '/settings')
  await expect(settings.getByRole('heading')).toHaveText('私密设置')
  const sibling = await context.newPage()
  try {
    await sibling.goto(page.url())
    await expect(sibling.getByRole('dialog', { name: '个人中心' })).toBeVisible()
    await expect(sibling.locator('body')).not.toContainText('私密设置')
    await expect(sibling.getByRole('switch')).toHaveCount(0)
    await at(sibling, '/')
  } finally {
    await sibling.close()
  }
  await page.bringToFront()
  await button(page, '修改四位码').click()
  await button(page, '返回私密设置').click()
  await expect(settings).toBeVisible()
  await button(page, '返回个人中心').click()
  await expect(profile).toBeVisible()
  await at(page, '/')
  await page.goForward()
  await expect(settings).toBeVisible()
  await page.goForward()
  await expect(page.getByRole('dialog', { name: '修改四位码' })).toBeVisible()
  await page.goBack()
  await expect(settings).toBeVisible()
  await page.goBack()
  await expect(profile).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button(page, '个人中心').click()
  await entry.click()
  await button(page, '关闭').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await at(page, '/')
  await page.locator('header .word').click({ clickCount: 3 })
  await button(page, '立即隐藏').click()
  await button(page, '个人中心').click()
  await expect(profile).toBeVisible()
  await expect(entry).toHaveCount(0)
  await button(page, '个人中心').click()
  await unlock(page)
  await button(page, '个人中心').click()
  await entry.click()
  await page.getByRole('switch').click()
  await page.getByLabel('当前登录密码', { exact: true }).fill('unsaved')
  await button(page, '返回个人中心').click()
  await expect(profile).toBeVisible()
  await entry.click()
  await expect(page.getByRole('switch')).toBeChecked()
  await expect(page.getByLabel('当前登录密码', { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(profile).toBeVisible()
  await expect(entry).toHaveCount(0)
  await at(page, '/')
  await page.goForward()
  await expect(profile).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0)
  await at(page, '/')
})

test('direct private links ask for a fresh grant and a canceled prompt returns home', async ({
  page,
  context,
}, info) => {
  const name = info.project.name + '独占路径'
  await login(page)
  await unlock(page)
  await create(page, name, '不随地址保存的内容', '私密')
  await upload(page, 2)
  await cover(page, name).click()
  await page.locator('.deck').click()
  await page.locator('.thumb').nth(1).click()
  await expect(page.locator('.sheet-count')).toHaveText('2 / 2')
  const link = page.url()
  expect(path(page)).toMatch(/^\/album\/[\da-f-]+\/photo\/[\da-f-]+$/)
  const fresh = await context.newPage()
  try {
    const requests: string[] = []
    fresh.on('request', (request) => requests.push(request.url()))
    await fresh.goto(link)
    const pin = fresh.getByLabel('四位码', { exact: true })
    await expect(pin).toBeVisible()
    await expect(fresh.locator('.viewer,.deck')).toHaveCount(0)
    await expect(fresh.locator('body')).not.toContainText(name)
    const albumId = new URL(link).pathname.split('/')[2]
    expect(requests.some((r) => r.endsWith('/api/albums/' + albumId))).toBe(false)
    await button(fresh, '关闭').click()
    await at(fresh, '/')
    await expect(cover(fresh, name)).toHaveCount(0)
    await fresh.goto(link)
    await pin.fill(account.pin)
    await expect(fresh.locator('.sheet-count')).toHaveText('2 / 2')
    await loaded(fresh.locator('.current img'))
    await expect(fresh).toHaveURL(link)
    const state = await fresh.evaluate(() => JSON.stringify(history.state))
    expect(state).not.toContain(name)
    expect(state).not.toContain('不随地址保存的内容')
    await fresh.reload()
    await expect(pin).toBeVisible()
    await expect(fresh.locator('body')).not.toContainText(name)
    await pin.fill(account.pin)
    await expect(fresh.locator('.sheet-count')).toHaveText('2 / 2')
    await button(fresh, '收起大图').click()
    await at(fresh, '/album/' + albumId)
    await button(fresh, '返回全部相册').click()
    await at(fresh, '/')
    await expect(cover(fresh, name)).toBeVisible()
  } finally {
    await fresh.close()
  }
})

test('an external link survives sign-in and an unavailable photo falls back to its album', async ({
  page,
  browser,
}, info) => {
  const name = info.project.name + '直达'
  await login(page)
  await create(page, name)
  await upload(page, 3)
  await cover(page, name).click()
  await button(page, '切换至网格').click()
  await page.locator('.cell').nth(2).click()
  await expect(page.locator('.viewer')).toBeVisible()
  const link = page.url()
  const fresh = await browser.newPage()
  try {
    await fresh.goto(link)
    await fresh.getByLabel('账号').fill(account.username)
    await fresh.getByLabel('密码').fill(account.password)
    await button(fresh, '登录').click()
    await expect(fresh.locator('.sheet-count')).toHaveText('3 / 3')
    await fresh.goto(link.replace(/photo\/[\da-f-]+/, 'photo/11111111-1111-4111-8111-111111111111'))
    await expect(fresh.locator('.cell')).toHaveCount(3)
    await expect(fresh.locator('.viewer')).toHaveCount(0)
    await at(fresh, new URL(link).pathname.split('/photo/')[0] + '?view=grid')
    expect((await fresh.request.get(new URL('/api/unknown', link).href)).status()).toBe(404)
    expect((await fresh.request.get(new URL('/unknown', link).href)).status()).toBe(404)
  } finally {
    await fresh.close()
  }
})

test('an empty album has a reloadable address and returns to the shelf', async ({ page }, info) => {
  const name = info.project.name + '空相册'
  await login(page)
  await create(page, name)
  await button(page, '关闭').click()
  await at(page, '/')
  const albums: Album[] = await (await page.request.get('/api/albums')).json()
  const route = '/album/' + albums.find((a) => a.name === name)!.id
  await cover(page, name).click()
  await at(page, route)
  await expect(page.locator('.dropzone')).toBeVisible()
  await page.reload()
  await expect(page.locator('.dropzone')).toBeVisible()
  await at(page, route)
  await page.goBack()
  await at(page, '/')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goForward()
  await expect(page.locator('.dropzone')).toBeVisible()
  await button(page, '关闭').click()
  await at(page, '/')
  await expect(cover(page, name)).toBeVisible()
})

test.describe('in-flight navigation', () => {
  test.use({ serviceWorkers: 'block' })
  test('Back cancels a pending album even if its response arrives later', async ({ page }, info) => {
    const name = info.project.name + '稍后加载'
    await login(page)
    await create(page, name)
    await upload(page, 2)
    const albums: Album[] = await (await page.request.get('/api/albums')).json()
    const id = albums.find((a) => a.name === name)!.id
    const path = '/api/albums/' + id
    let release!: () => void
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**' + path, async (route) => {
      const response = await route.fetch()
      await paused
      await route.fulfill({ response })
    })
    const started = page.waitForRequest('**' + path)
    await cover(page, name).click()
    await started
    await at(page, '/album/' + id)
    await page.goBack()
    await at(page, '/')
    const finished = page.waitForResponse('**' + path)
    release()
    await finished
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    await expect(page.locator('.deck')).toHaveCount(0)
    await expect(cover(page, name)).toBeVisible()
    await at(page, '/')
    await page.unroute('**' + path)
    let finish!: () => void
    const second = new Promise<void>((resolve) => {
      finish = resolve
    })
    await page.route(
      '**' + path,
      async (route) => {
        await second
        await route.continue()
      },
      { times: 1 },
    )
    const forward = page.waitForRequest('**' + path)
    await page.goForward()
    await forward
    const session = page.waitForResponse('**/api/session')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await session
    finish()
    await expect(page.locator('.deck')).toBeVisible()
    await at(page, '/album/' + id)
  })
})
