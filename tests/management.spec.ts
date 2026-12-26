import { test, expect, type Page } from '@playwright/test'
import type { Album, AlbumView } from '../shared/model.js'
import { cover, login, create, upload, unlock, note, loaded, dragBetween } from './browser.js'

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const choose = async (label: string, value: string) => {
    const select = page.getByRole('combobox', { name: label, exact: true })
    const id = await select.locator('option').filter({ hasText: value }).getAttribute('value')
    await select.selectOption(id!)
  }
  const organize = async (action: string) => {
    await button('整理相册').click()
    const operation = page.getByRole('combobox', { name: '操作', exact: true })
    await expect(operation).toHaveValue('')
    await operation.selectOption(action)
  }
  const profile = async (item: string) => {
    await button('个人中心').click()
    await button(item).click()
  }
  const album = async (name: string): Promise<AlbumView> => {
    const albums: Album[] = await (await page.request.get('/api/albums')).json()
    const id = albums.find((a) => a.name === name)!.id
    return (await page.request.get('/api/albums/' + id)).json()
  }
  const lock = async () => {
    await page.locator('header .word').click({ clickCount: 3 })
    await button('立即隐藏').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  return { button, choose, organize, profile, album, lock }
}

test('new album from several sources, shared photos, rename, fixed cover and manual ordering', async ({
  page,
}, info) => {
  const prefix = info.project.name
  const a = prefix + '相纸',
    b = prefix + '胶卷',
    c = prefix + '剪贴',
    renamed = prefix + '画册'
  const { button, choose, organize, album } = controls(page)
  await login(page)
  await create(page, a)
  await upload(page, 2)
  await create(page, b)
  await upload(page, 1)
  await create(page, c)
  await button('从其他相册选择').click()
  await choose('从相册选择', a)
  await button('全选').click()
  await choose('从相册选择', b)
  await button('选择第1张照片').click()
  await button('添加 3 张照片').click()
  await expect(cover(page, c)).toContainText('3 张')
  const data = await album(c)
  expect(data.photos.map((p) => p.id)).toEqual([
    ...(await album(a)).photos.map((p) => p.id),
    ...(await album(b)).photos.map((p) => p.id),
  ])
  await cover(page, c).click()
  await organize('cover')
  await button('选择第2张照片').click()
  await button('设置封面').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await album(c)).cover?.id).toBe(data.photos[1].id)
  await button('切换至网格').click()
  const photos = page.locator('.cell')
  await dragBetween(page, photos.nth(2), photos.first())
  await expect(button('撤销')).toBeVisible()
  await button('切换至叠放').click()
  await expect(page.locator('.number')).toHaveText('2 / 3')
  const reordered = await album(c)
  expect(reordered.photos[0].id).toBe(data.photos[2].id)
  expect(reordered.cover?.id).toBe(data.photos[1].id)
  await organize('rename')
  await page.getByLabel('相册名称', { exact: true }).fill(renamed)
  await button('重命名相册').click()
  await expect(page.locator('.reader h2').first()).toHaveText(renamed)
  await button('返回全部相册').click()
  await dragBetween(page, cover(page, renamed), cover(page, b))
  await expect(button('撤销')).toBeVisible()
  await expect(page.locator('.cover .label').first()).toHaveText(b)
  await page.reload()
  await expect(page.locator('.cover .label').nth(1)).toHaveText(renamed)
  await cover(page, renamed).click()
  await organize('cover')
  await button('恢复默认').click()
  await button('设置封面').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await album(renamed)).cover?.id).toBe(data.photos[2].id)
})

test('cross-album confirmation, per-album notes, private trash and last normal removal', async ({
  page,
}, info) => {
  const a = info.project.name + '幕布',
    b = info.project.name + '展台'
  const { button, choose, organize, profile, album, lock } = controls(page)
  await login(page)
  await create(page, b)
  await button('关闭').click()
  await unlock(page)
  await create(page, a, '藏起来的相册', '私密')
  await upload(page, 1)
  await cover(page, a).click()
  await note(page, '只在幕布里看')
  await organize('link')
  await choose('目标相册', b)
  await button('选择第1张照片').click()
  await expect(page.locator('.warning')).toContainText('无需四位码')
  await button('添加到相册').click()
  expect((await album(b)).count).toBe(0)
  await button('确认添加到相册').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button('返回全部相册').click()
  await lock()
  await expect(cover(page, a)).toHaveCount(0)
  await expect(cover(page, b)).toContainText('1 张')
  await loaded(cover(page, b).locator('img'))
  await cover(page, b).click()
  await expect(page.locator('body')).not.toContainText('只在幕布里看')
  const p = (await album(b)).photos[0]
  const original = '/api/photos/' + p.id + '/original?v=' + p.version
  expect((await page.request.get(original)).status()).toBe(200)
  await note(page, '展台的题词')
  await organize('remove')
  await button('选择第1张照片').click()
  await button('从相册移除').click()
  await expect(page.locator('.confirmText')).not.toContainText('私密')
  await button('确认从相册移除').click()
  await expect(cover(page, b)).toContainText('0 张')
  expect((await page.request.get(original)).status()).toBe(404)
  await unlock(page)
  await cover(page, a).click()
  await expect(page.locator('.photo-note')).toContainText('只在幕布里看')
  await organize('delete')
  await button('删除相册').click()
  await expect(page.locator('.confirmText')).toContainText('1 张将移入')
  await button('确认删除相册').click()
  await expect(cover(page, a)).toHaveCount(0)
  await lock()
  await profile('最近删除')
  await expect(page.getByRole('dialog')).not.toContainText('私密')
  await expect(page.getByRole('dialog')).not.toContainText(a)
  await button('关闭').click()
  await unlock(page)
  await profile('最近删除')
  await button('私密').click()
  const row = page.locator('.recentList button').filter({ hasText: a })
  await loaded(row.locator('img'))
  await row.click()
  await button('还原 1 张').click()
  await expect(row).toHaveCount(0)
  await button('关闭').click()
  await expect(cover(page, a)).toContainText('1 张')
  await cover(page, a).click()
  await expect(page.locator('.photo-note')).toContainText('只在幕布里看')
  expect((await page.request.get(original)).status()).toBe(404)
})

test('mixed removal preview, empty album deletion, restore and explicit permanent removal', async ({
  page,
}, info) => {
  const a = info.project.name + '日出',
    b = info.project.name + '天光'
  const { button, choose, organize, profile, album } = controls(page)
  await login(page)
  await create(page, b)
  await button('关闭').click()
  await create(page, a)
  await upload(page, 3)
  const original = await album(a)
  await cover(page, a).click()
  await organize('link')
  await choose('目标相册', b)
  await button('选择第1张照片').click()
  await button('添加到相册').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await organize('remove')
  await button('全选').click()
  await button('从相册移除').click()
  await expect(page.locator('.confirmText')).toContainText('1 张只从本相册移除')
  await expect(page.locator('.confirmText')).toContainText('2 张')
  await button('选择第2张照片').click()
  await expect(page.locator('.confirmText')).toHaveCount(0)
  await button('全选').click()
  await button('从相册移除').click()
  await button('确认从相册移除').click()
  await expect(cover(page, a)).toContainText('0 张')
  await expect(cover(page, b)).toContainText('1 张')
  await cover(page, a).click()
  await organize('delete')
  await button('删除相册').click()
  await button('确认删除相册').click()
  await expect(cover(page, a)).toHaveCount(0)
  await profile('最近删除')
  const rows = page.locator('.recentList button').filter({ hasText: a })
  await expect(rows).toHaveCount(2)
  await rows.first().click()
  await button('还原 1 张').click()
  await expect(rows).toHaveCount(1)
  await rows.first().click()
  await button('彻底删除').click()
  await expect(page.getByRole('alert')).toContainText('无法撤销')
  await button('取消').click()
  await expect(rows).toHaveCount(1)
  await button('彻底删除').click()
  await button('返回个人中心').click()
  await expect(page.getByRole('dialog', { name: '个人中心' })).toBeVisible()
  await button('最近删除').click()
  await expect(rows).toHaveCount(1)
  await expect(button('确认彻底删除')).toHaveCount(0)
  await expect(button('彻底删除')).toBeDisabled()
  await rows.first().click()
  await button('彻底删除').click()
  await button('确认彻底删除').click()
  await expect(rows).toHaveCount(0)
  await button('关闭').click()
  await expect(cover(page, a)).toContainText('1 张')
  expect((await album(a)).photos[0].id).toBe(original.photos[1].id)
  expect((await album(b)).photos[0].id).toBe(original.photos[0].id)
})

test('an empty album can be made private without uploading a photo', async ({ page }, info) => {
  const name = info.project.name + '空白手记'
  const { button, organize, lock } = controls(page)
  await login(page)
  await unlock(page)
  await create(page, name, '留下相册备注', '普通')
  await organize('privacy')
  await button('设为私密').click()
  await expect(cover(page, name)).toContainText('私密 · 0 张')
  await expect(cover(page, name)).toContainText('留下相册备注')
  await lock()
  await expect(cover(page, name)).toHaveCount(0)
})

test('changing album privacy updates a locked device and preserves the open album', async ({
  page,
  browser,
}, info) => {
  const name = info.project.name + '潮汐切换'
  const { button, organize, album, lock } = controls(page)
  await login(page)
  await create(page, name, '相册里的文字')
  await upload(page, 2)
  const before = await album(name)
  const other = await browser.newPage()
  try {
    await login(other)
    await cover(other, name).click()
    await other.getByRole('button', { name: '整理相册' }).click()
    await expect(other.locator('option[value=privacy]')).toHaveCount(0)
    await other.getByRole('button', { name: '关闭', exact: true }).click()
    await other.locator('.deck').click()
    await loaded(other.locator('.current img'))

    await page.bringToFront()
    await unlock(page)
    await cover(page, name).click()
    await button('切换至网格').click()
    await page.locator('.cell').nth(1).click()
    await button('收起大图').click()
    await organize('privacy')
    await expect(page.locator('.warning')).toContainText('其他普通相册')
    await button('设为私密').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.cell').nth(1)).toHaveAttribute('aria-current', 'true')
    await expect(other.locator('.viewer,.reader')).toHaveCount(0)
    await expect(other).toHaveURL('/')
    await expect(cover(other, name)).toHaveCount(0)
    await expect(other.locator('body')).not.toContainText('相册里的文字')
    const url = '/api/albums/' + before.id
    expect((await other.request.get(url)).status()).toBe(404)
    await button('返回全部相册').click()
    await expect(cover(page, name)).toContainText('私密')
    await lock()
    await expect(cover(page, name)).toHaveCount(0)

    await unlock(page)
    await cover(page, name).click()
    await organize('privacy')
    await expect(page.locator('.warning')).toContainText('照片备注和相册备注')
    await button('转为普通').click()
    await button('取消').click()
    expect((await other.request.get(url)).status()).toBe(404)
    await button('转为普通').click()
    await button('确认转为普通').click()
    await expect(cover(other, name)).toContainText('相册里的文字')
    expect(await album(name)).toEqual(before)
  } finally {
    await other.close()
  }
})

test('a locked sibling tab drops a removed photo and private sharing uses a single original', async ({
  page,
  context,
}, info) => {
  const a = info.project.name + '相窗',
    b = info.project.name + '抽屉',
    c = info.project.name + '春雨'
  const { button, choose, organize, album } = controls(page)
  const downloads: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/original?v=')) downloads.push(request.url())
  })
  await login(page)
  await create(page, a)
  await upload(page, 2)
  const p = (await album(a)).photos[0]
  await loaded(cover(page, a).locator('img'))
  await unlock(page)
  await create(page, b, '', '私密')
  await button('从其他相册选择').click()
  await choose('从相册选择', a)
  await button('选择第1张照片').click()
  await button('添加 1 张照片').click()
  await loaded(cover(page, b).locator('img'))
  expect(downloads.filter((url) => url.includes(p.id))).toHaveLength(1)
  const other = await context.newPage()
  try {
    await other.goto('/')
    await expect(cover(other, b)).toHaveCount(0)
    await cover(other, a).click()
    await other.locator('.deck').click()
    await loaded(other.locator('.current img'))
    await page.bringToFront()
    await cover(page, a).click()
    await organize('move')
    await choose('目标相册', b)
    await button('选择第1张照片').click()
    await button('移动到相册').click()
    await button('确认移动到相册').click()
    await expect(page.locator('.number')).toHaveText('1 / 1')
    await expect(other.locator('.viewer')).toHaveCount(0)
    await expect(other.locator('.number')).toHaveText('1 / 1')
    const original = '/api/photos/' + p.id + '/original?v=' + p.version
    expect((await other.request.get(original)).status()).toBe(404)
    await button('返回全部相册').click()
    await loaded(cover(page, b).locator('img'))
    await create(page, c, '', '普通')
    await button('从其他相册选择').click()
    await choose('从相册选择', b)
    await button('选择第1张照片').click()
    await expect(page.locator('.warning')).toContainText('无需四位码')
    await button('添加 1 张照片').click()
    expect((await other.request.get(original)).status()).toBe(404)
    await button('确认添加 1 张照片').click()
    await expect(cover(page, c)).toContainText('1 张')
    expect((await other.request.get(original)).status()).toBe(200)
  } finally {
    await other.close()
  }
})
