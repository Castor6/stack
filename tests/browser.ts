import { expect, type Page, type Locator } from '@playwright/test'
import { fixture, account } from './support.js'

export async function login(page: Page) {
  await page.goto('/')
  await page.getByLabel('账号').fill(account.username)
  await page.getByLabel('密码').fill(account.password)
  await page.getByRole('button', { name: '登录' }).click()
  await expect(page.locator('header .word')).toBeVisible()
}
export async function unlock(page: Page) {
  await page.locator('header .word').click({ clickCount: 3 })
  await page.getByLabel('四位码', { exact: true }).fill(account.pin)
  await expect(page.locator('.modal')).toHaveCount(0)
}
export async function create(page: Page, name: string, note = '相册手记', type?: '普通' | '私密') {
  await page.getByRole('button', { name: '新建相册', exact: true }).click()
  if (type) {
    await expect(page.getByRole('button', { name: '私密', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    if (type === '普通') await page.getByRole('button', { name: '普通', exact: true }).click()
  } else await expect(page.locator('.typeSwitch')).toHaveCount(0)
  await page.getByLabel('相册名称').fill(name)
  await page.getByLabel('相册备注', { exact: true }).fill(note)
  await page.getByRole('button', { name: '创建相册' }).click()
  await expect(page.locator('.dropzone')).toBeVisible()
}
export async function upload(page: Page, count = 4) {
  const files = await Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const fmt = (['jpeg', 'png', 'webp'] as const)[i % 3]
      return {
        name: '照片-' + i + '.' + fmt,
        mimeType: 'image/' + fmt,
        buffer: await fixture(fmt, i % 2 ? 900 : 500, i % 2 ? 550 : 800),
      }
    }),
  )
  await page.locator('input[type=file]').setInputFiles(files)
  await page.getByRole('button', { name: '完成' }).click()
}
export async function loaded(el: Locator) {
  await el.waitFor({ state: 'attached', timeout: 30000 })
  await expect
    .poll(() => el.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), {
      timeout: 26000,
    })
    .toBe(true)
}

export async function deckSettled(deck: Locator) {
  await deck.evaluate(async (el) => {
    // A photo's infinite loading shimmer is independent of the card transition.
    const turns = el
      .getAnimations({ subtree: true })
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
    await Promise.allSettled(turns.map((turn) => turn.finished))
  })
}
export async function drag(page: Page, element: Locator, dx: number, dy: number) {
  const bounds = (await element.boundingBox())!
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 12 })
  await page.mouse.up()
}
export async function note(page: Page, text: string, kind = '照片') {
  await page.getByRole('button', { name: '编辑' + kind + '备注', exact: true }).click()
  await page.locator('.modal textarea').fill(text)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.modal')).toHaveCount(0)
}
export function cover(page: Page, name: string) {
  return page.locator('.cover').filter({ hasText: name })
}

export async function dragBetween(page: Page, source: Locator, destination: Locator) {
  const a = (await source.boundingBox())!,
    b = (await destination.boundingBox())!
  await drag(
    page,
    source,
    b.x + b.width / 2 - a.x - a.width / 2,
    b.y + b.height / 2 - a.y - a.height / 2,
  )
}
