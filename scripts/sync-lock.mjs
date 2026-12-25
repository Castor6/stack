import { readFileSync, writeFileSync } from 'node:fs'

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const { version } = read('package.json')
const lock = read('package-lock.json')
lock.version = lock.packages[''].version = version
writeFileSync('package-lock.json', JSON.stringify(lock, null, 2) + '\n')
