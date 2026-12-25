import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
const base = 'client/public/'
const svg = await readFile(base + 'stack.svg')
for (const size of [180, 192, 512]) {
  const image = sharp(svg, { density: 576 }).resize(size)
  if (size === 180) image.flatten({ background: '#f45d2c' })
  await image.png().toFile(base + (size === 180 ? 'apple-touch-icon' : 'stack-' + size) + '.png')
}
