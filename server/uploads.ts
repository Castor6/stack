import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { open, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FastifyRequest } from 'fastify'
import sharp from 'sharp'
import { MAX_FILE_BYTES, type Album, type Format, type Photo } from '../shared/model.js'
import type { Library } from './db.js'
import { ApiError } from './error.js'

// Do not keep file handles open across the atomic move on Windows.
sharp.cache(false)
const invalid = () => new ApiError(415, '请选择有效的 JPEG、PNG、WebP 或 HEIC 静态照片')
const formats: Partial<Record<string, Format>> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP' }

// libpng can expose an animated PNG as just its first frame. Its animation
// control chunk must precede the first image data chunk.
async function staticPng(path: string) {
  const file = await open(path, 'r')
  const chunk = Buffer.alloc(8)
  let offset = 8
  try {
    while (offset < MAX_FILE_BYTES) {
      const { bytesRead } = await file.read(chunk, 0, 8, offset)
      if (bytesRead !== 8) return false
      const type = chunk.toString('latin1', 4)
      if (type === 'IDAT') return true
      if (type === 'acTL' || type === 'IEND') return false
      offset += chunk.readUInt32BE() + 12
    }
    return false
  } finally {
    await file.close()
  }
}

async function inspect(path: string) {
  const image = sharp(path, { limitInputPixels: 80_000_000, failOn: 'error' })
  try {
    const meta = await image.metadata()
    const format = meta.format === 'heif' && meta.compression === 'hevc' ? 'HEIC' : formats[meta.format]
    const { width, height } = meta.autoOrient
    if (!format || !width || !height || (meta.pages ?? 1) > 1) throw invalid()
    if (format === 'PNG' && !(await staticPng(path))) throw invalid()
    // Inspect the file itself. HEVC pixels are decoded only on the client.
    if (format !== 'HEIC') await image.stats()
    return { format, width, height }
  } catch {
    throw invalid()
  }
}

export async function upload(
  req: FastifyRequest,
  library: Library,
  dir: string,
  album: Album,
  uploadId: string,
  canReadPrivate: () => boolean,
) {
  const albumId = album.id
  const id = randomUUID()
  const temp = join(dir, '.' + id + '.part')
  const dest = join(dir, id)
  let moved = false,
    stored = false
  try {
    let name = ''
    for await (const part of req.parts()) {
      if (part.type !== 'file' || part.fieldname !== 'photo' || name) throw invalid()
      name = part.filename
        .replace(/^.*[\\/]/, '')
        .replace(/[\x00-\x1f\x7f]/g, '')
        .slice(0, 255)
      await pipeline(part.file, createWriteStream(temp, { flags: 'wx', mode: 0o600 }))
      if (part.file.truncated) throw new ApiError(413, '单张照片不能超过 64 MB')
    }
    if (!name) throw invalid()
    const info = await inspect(temp)
    const { size: bytes } = await stat(temp)
    const photo: Photo = {
      id,
      albumId,
      name,
      ...info,
      bytes,
      version: randomUUID(),
      createdAt: Date.now(),
      note: '',
      position: 0.5,
      isPrivate: album.isPrivate,
    }
    await rename(temp, dest)
    moved = true
    // A slow transfer can outlive the page grant or the destination's privacy setting.
    const unlocked = canReadPrivate()
    library.album(albumId, unlocked, album.isPrivate)
    const previous = library.byUpload(uploadId, albumId, unlocked)
    if (previous) return previous
    library.add(photo, uploadId)
    stored = true
    return photo
  } finally {
    if (!stored) await unlink(moved ? dest : temp).catch(() => {})
  }
}
