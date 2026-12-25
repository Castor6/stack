declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  interface HeifImage {
    is_primary(): boolean
    get_width(): number
    get_height(): number
    display(target: ImageData, callback: (image: ImageData | null) => void): void
    free(): void
  }
  const heif: () => { HeifDecoder: new () => { decode(data: Uint8Array): HeifImage[] } }
  export default heif
}
