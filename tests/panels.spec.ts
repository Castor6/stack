import { expect, test, type Locator, type Page } from '@playwright/test'
import { cover, create, login, unlock, upload } from './browser.js'
import { account } from './support.js'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function expectAnchored(page: Page) {
  const menu = page.getByRole('dialog', { name: '个人中心' })
  const trigger = button(page, '个人中心')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(menu).toBeVisible()
  await expect(menu.locator('.accountMenu button svg')).toHaveCount(0)
  await expect(menu.getByRole('heading')).toHaveCount(0)
  await expect(menu.getByRole('button', { name: '关闭', exact: true })).toHaveCount(0)
  await expect(menu.locator('.identity')).toContainText(account.username)
  await expect(page.locator('.modal')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  expect(
    await page.locator('.modal').evaluate((el) => {
      const style = getComputedStyle(el)
      return style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter')
    }),
  ).toBe('none')
  await expect
    .poll(async () => {
      const anchor = await trigger.boundingBox()
      const popup = await menu.boundingBox()
      if (!anchor || !popup) return false
      const gap = popup.y - anchor.y - anchor.height
      return (
        gap > 0 &&
        gap < 16 &&
        popup.x > 0 &&
        Math.abs(popup.x + popup.width - anchor.x - anchor.width) < 1
      )
    })
    .toBe(true)
}

test('the profile aligns with its trigger, follows resizing and restores focus and history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await login(page)
  const trigger = button(page, '个人中心')
  const menu = page.getByRole('dialog', { name: '个人中心' })
  await trigger.click()
  await expectAnchored(page)
  await trigger.click()
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.press('Enter')
  await expect(button(page, '最近删除')).toBeFocused()
  await page.setViewportSize({ width: 320, height: 568 })
  await expectAnchored(page)
  await button(page, '最近删除').click()
  await expect(menu).toHaveCount(0)
  const trash = page.getByRole('dialog', { name: '最近删除' })
  await expect(trash).toHaveCSS('border-radius', '0px')
  await expect(trash).toHaveCSS('height', '568px')
  await page.goBack()
  await expectAnchored(page)
  await button(page, '退出登录').click()
  await button(page, '返回个人中心').click()
  await expectAnchored(page)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.mouse.click(8, 12)
  await expect(menu).toHaveCount(0)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

// Mobile keyboards change the visual viewport independently from the layout viewport.
async function keyboard(page: Page, height?: number, top = 0) {
  await page.evaluate(
    ({ height, top }) => {
      const viewport = visualViewport!
      if (height === undefined) {
        Reflect.deleteProperty(viewport, 'height')
        Reflect.deleteProperty(viewport, 'offsetTop')
      } else {
        Object.defineProperties(viewport, {
          height: { configurable: true, value: height },
          offsetTop: { configurable: true, value: top },
        })
      }
      viewport.dispatchEvent(new Event('resize'))
      viewport.dispatchEvent(new Event('scroll'))
    },
    { height, top },
  )
}

async function expectCentered(panel: Locator, height: number, top = 0) {
  await expect
    .poll(async () => {
      const box = await panel.boundingBox()
      return (
        !!box &&
        box.x >= 19 &&
        box.y > top &&
        box.y + box.height < top + height &&
        Math.abs(box.y + box.height / 2 - top - height / 2) < 1
      )
    })
    .toBe(true)
}

test('create stays above the keyboard, keeps focus and scrolls inside the form on short screens', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  await unlock(page)
  await button(page, '新建相册').click()
  const form = page.getByRole('dialog', { name: '新建相册' })
  const name = page.getByLabel('相册名称')
  const note = page.getByLabel('相册备注', { exact: true })
  await expect(form).toBeFocused()
  await expectCentered(form, 844)
  const noteHeight = await note.evaluate((el) => el.clientHeight)
  expect(noteHeight).toBeGreaterThan(160)
  await name.click()
  await expect(name).toBeFocused()
  await keyboard(page, 418, 38)
  await expectCentered(form, 418, 38)
  await expect(name).toBeFocused()
  const save = button(page, '创建相册')
  await expect(save).toBeInViewport({ ratio: 1 })
  expect(await save.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(38 + 418)
  expect(await note.evaluate((el) => el.clientHeight)).toBeLessThan(noteHeight)
  await expect(button(page, '私密')).toHaveAttribute('aria-pressed', 'true')
  await name.fill(info.project.name + '林间')
  await keyboard(page, 204, 76)
  await expectCentered(form, 204, 76)
  for (const field of [name, note, name]) {
    await field.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }))
    await expect(field).toBeFocused()
    await expect(field).toBeInViewport({ ratio: 1 })
  }
  const text = '落日\n晚霞\n归途\n江畔\n灯火\n渡船\n月光'
  await note.fill(text)
  await save.scrollIntoViewIfNeeded()
  await expect(save).toBeInViewport({ ratio: 1 })
  await keyboard(page)
  await expectCentered(form, 844)
  await expect(name).toHaveValue(info.project.name + '林间')
  await expect(note).toHaveValue(text)
  expect(await note.evaluate((el) => el.clientHeight)).toBe(noteHeight)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await button(page, '创建相册').click()
  await expectCentered(page.getByRole('dialog', { name: '上传照片' }), 844)
  await button(page, '编辑相册备注').click()
  await expect(note).toHaveValue(text)
  expect(await note.evaluate((el) => el.clientHeight)).toBe(noteHeight)
})

test('mobile photo management uses the full screen and the album menu stays anchored', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  const album = info.project.name + '湖光'
  await create(page, album)
  await upload(page, 2)
  await cover(page, album).click()
  await button(page, '个人中心').click()
  await expectAnchored(page)
  await button(page, '个人中心').click()
  await button(page, '整理相册').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveCSS('width', '390px')
  await expect(dialog).toHaveCSS('height', '844px')
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(dialog).toHaveCSS('width', '530px')
  await page.setViewportSize({ width: 390, height: 844 })
  const operation = dialog.getByRole('combobox', { name: '操作', exact: true })
  await operation.selectOption('delete')
  await button(page, '删除相册').click()
  await expectCentered(dialog, 844)
  await expect(button(page, '取消')).toBeFocused()
  await button(page, '取消').click()
  await expect(dialog).toHaveCSS('height', '844px')
  await expect(operation).toHaveValue('delete')
  await button(page, '关闭').click()
  await button(page, '返回全部相册').click()
  await create(page, info.project.name + '近岸')
  await button(page, '从其他相册选择').click()
  await expect(dialog).toHaveCSS('width', '390px')
  await expect(dialog).toHaveCSS('height', '844px')
  await button(page, '返回上传').click()
  await expectCentered(dialog, 844)
})

test('account fields follow keyboard panning and returning to the menu discards edits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await login(page)
  await button(page, '个人中心').click()
  await button(page, '修改账密').click()
  const form = page.getByRole('dialog', { name: '修改账密' })
  const current = page.getByLabel('当前登录密码', { exact: true })
  const last = page.getByLabel('确认新密码', { exact: true })
  await expect(form).toBeFocused()
  await current.click()
  await expect(current).toBeFocused()
  await keyboard(page, 220, 0)
  await expectCentered(form, 220)
  await expect(current).toBeInViewport({ ratio: 1 })
  await last.fill('unsaved')
  await page.evaluate(() => {
    Object.defineProperty(visualViewport!, 'offsetTop', { configurable: true, value: 85 })
    visualViewport!.dispatchEvent(new Event('scroll'))
  })
  await expectCentered(form, 220, 85)
  await expect(last).toBeFocused()
  await expect(last).toBeInViewport({ ratio: 1 })
  await keyboard(page)
  await expectCentered(form, 568)
  await button(page, '返回个人中心').click()
  await expectAnchored(page)
  await button(page, '修改账密').click()
  await expect(last).toHaveValue('')
  await button(page, '关闭').click()
  await expect(button(page, '个人中心')).toBeFocused()
  await page.setViewportSize({ width: 568, height: 320 })
  await unlock(page)
  await button(page, '个人中心').click()
  await expectAnchored(page)
  await expect(button(page, '退出登录')).toBeInViewport({ ratio: 1 })
  await button(page, '修改账密').click()
  await expectCentered(form, 320)
  await expect(button(page, '保存')).toBeInViewport({ ratio: 1 })
})

test.describe('touch input', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('mobile dialogs wait for a tap before editing', async ({ page }, info) => {
    await login(page)
    const dialog = page.getByRole('dialog')
    const album = info.project.name + '溪流'
    await create(page, album)
    await upload(page, 1)
    await cover(page, album).tap()
    for (const label of ['相册备注', '照片备注']) {
      await button(page, '编辑' + label).tap()
      await expect(dialog).toBeFocused()
      const field = dialog.getByLabel(label, { exact: true })
      await field.tap()
      await expect(field).toBeFocused()
      await button(page, '关闭').tap()
    }
    await button(page, '返回全部相册').tap()
    await page.setViewportSize({ width: 844, height: 390 })
    await page.locator('header .word').click({ clickCount: 3 })
    await expect(dialog).toBeFocused()
    const pin = dialog.getByLabel('四位码', { exact: true })
    await pin.tap()
    await expect(pin).toBeFocused()
    await pin.fill(account.pin)
    await expect(dialog).toHaveCount(0)
    await button(page, '个人中心').tap()
    await button(page, '私密设置').tap()
    await page.getByRole('switch', { name: '私密保护' }).tap()
    const password = dialog.getByLabel('当前登录密码', { exact: true })
    await expect(password).toBeVisible()
    await expect(password).not.toBeFocused()
    await button(page, '取消').tap()
    await button(page, '修改四位码').tap()
    await expect(dialog).toBeFocused()
    await password.tap()
    await expect(password).toBeFocused()
  })
})

test('desktop forms still focus the first field', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await login(page)
  await button(page, '新建相册').click()
  await expect(page.getByLabel('相册名称')).toBeFocused()
  await expect(page.getByLabel('相册备注', { exact: true })).toHaveAttribute('rows', '2')
  await button(page, '关闭').click()
  await button(page, '个人中心').click()
  await button(page, '修改账密').click()
  await expect(page.getByLabel('当前登录密码', { exact: true })).toBeFocused()
})
