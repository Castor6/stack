import { buildApp } from './app.js'
import { config } from './config.js'
import { checkLibrary } from './library-check.js'

const options = config()
if (process.argv.includes('--preview')) {
  options.host = '127.0.0.1'
  options.port = 4173
  options.secure = false
}
if (process.env.STACK_REQUIRE_LIBRARY === 'true') checkLibrary(options)
const app = await buildApp(options)
console.log('stack', await app.listen({ host: options.host, port: options.port }))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
