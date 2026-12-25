import type { FullConfig } from '@playwright/test'
import { setup } from './support.js'

export default async function start(config: FullConfig) {
  const { port } = new URL(config.projects[0].use.baseURL!)
  const { app, cleanup } = await setup(true, Number(port))
  return async () => {
    await app.close()
    cleanup()
  }
}
