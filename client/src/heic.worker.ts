import init from 'libheif-js/libheif-wasm/libheif-bundle.mjs'

self.onmessage = async ({ data }: { data: ArrayBuffer }) => {
  try {
    const heif = init()
    const images = new heif.HeifDecoder().decode(new Uint8Array(data))
    const image = images.find((i) => i.is_primary()) ?? images[0]
    const w = image.get_width(),
      h = image.get_height()
    if (!w || !h || w * h > 80_000_000) throw new Error('Invalid HEIC dimensions')
    const pixels = await new Promise<ImageData>((resolve, reject) => {
      image.display(new ImageData(w, h), (result) => (result ? resolve(result) : reject()))
    })
    images.forEach((i) => i.free())
    if (typeof OffscreenCanvas === 'undefined') {
      self.postMessage(
        { width: w, height: h, rgba: pixels.data.buffer },
        { transfer: [pixels.data.buffer] },
      )
      return
    }
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d')!.putImageData(pixels, 0, 0)
    // A lossless display surface lives only until its last <img> releases it.
    self.postMessage(await canvas.convertToBlob({ type: 'image/png' }))
  } catch {
    self.postMessage(null)
  }
}
