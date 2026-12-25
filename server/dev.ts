import { createServer } from 'vite'
import { buildApp } from './app.js'
import { config } from './config.js'
const app = await buildApp({ ...config(), secure: false }, false)
await app.listen({ host: '127.0.0.1', port: 3210 })
const vite = await createServer()
await vite.listen()
vite.printUrls()
