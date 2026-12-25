import { buildApp } from './app.js'
import { config } from './config.js'

const options = config()
const app = await buildApp(options)
console.log('stack', await app.listen({ host: options.host, port: options.port }))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
