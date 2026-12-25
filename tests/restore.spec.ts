import { chromium, expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { account } from './support.js'
import { create, cover, loaded, login, unlock, upload } from './browser.js'

test('restoring a closed desktop browser keeps the login but cannot restore private content', async ({
  browserName,
  baseURL,
}, info) => {
  test.skip(browserName !== 'chromium', 'Chromium session restore uses a persistent desktop profile')
  const directory = await mkdtemp(join(tmpdir(), 'stack-browser-'))
  // The minimal headless shell cannot restore tabs. Exercise a full browser.
  const settings = { channel: info.project.use.channel ?? 'chromium', baseURL }
  const name = '远山' + info.project.name
  try {
    let url = ''
    const original = await chromium.launchPersistentContext(directory, settings)
    try {
      const tab = original.pages()[0] ?? (await original.newPage())
      await login(tab)
      await unlock(tab)
      await create(tab, name, '本页独占', '私密')
      await upload(tab, 1)
      await cover(tab, name).click()
      await tab.locator('.deck').click()
      await loaded(tab.locator('.current img'))
      url = tab.url()
      expect(url).toContain('/photo/')
      const blank = await original.newPage()
      await blank.bringToFront()
      await tab.bringToFront()
      await expect(tab.locator('.viewer')).toBeVisible()
      await blank.close()
    } finally {
      await original.close()
    }
    const restored = await chromium.launchPersistentContext(directory, {
      ...settings,
      args: ['--restore-last-session'],
    })
    try {
      await expect.poll(() => restored.pages().some((page) => page.url() === url)).toBe(true)
      const tab = restored.pages().find((page) => page.url() === url)!
      await expect(tab.locator('header .word')).toBeVisible()
      await expect(tab.locator('body')).not.toContainText('本页独占')
      await expect(tab.locator('.viewer,.deck,.strip')).toHaveCount(0)
      await expect(cover(tab, name)).toHaveCount(0)
      await tab.getByLabel('四位码', { exact: true }).fill(account.pin)
      await loaded(tab.locator('.current img'))
      await expect(tab).toHaveURL(url)
    } finally {
      await restored.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 4 })
  }
})
