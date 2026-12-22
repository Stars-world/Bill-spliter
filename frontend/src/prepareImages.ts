const maxImageBytes = 10 * 1024 * 1024
const maxBatchBytes = 32 * 1024 * 1024
const invalidImage = '请选择有效的 JPG、PNG 或 WebP 静态图片'

export type SelectedImage = { file: File; serverResize?: boolean }

async function imageSize(file: File, signal: AbortSignal) {
  let start = 0
  let header = new DataView(await file.slice(0, 65536).arrayBuffer())
  async function at(offset: number) {
    signal.throwIfAborted()
    if (offset + 32 > start + header.byteLength) {
      start = offset
      header = new DataView(await file.slice(start, start + 65536).arrayBuffer())
    }
    return new DataView(header.buffer, offset - start)
  }
  if (header.byteLength < 12) throw new Error(invalidImage)
  if (header.getUint16(0) === 0xffd8) {
    let offset = 2
    while (offset + 9 <= file.size) {
      const marker = await at(offset)
      if (marker.getUint8(0) !== 0xff) break
      const kind = marker.getUint8(1)
      if (kind === 0xff) { offset++; continue }
      if (kind === 0xda || kind === 0xd9) break
      if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
        return [marker.getUint16(7), marker.getUint16(5)]
      }
      offset += 2 + marker.getUint16(2)
    }
    throw new Error(invalidImage)
  }
  const tag = (view: DataView, offset: number) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset, 4))
  const png = header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a
  const webp = tag(header, 0) === 'RIFF' && tag(header, 8) === 'WEBP'
  if (!png && !webp) throw new Error(invalidImage)
  let offset = png ? 8 : 12
  let size: number[] | undefined
  while (offset + 8 <= file.size) {
    const chunk = await at(offset)
    const kind = tag(chunk, png ? 4 : 0)
    const length = chunk.getUint32(png ? 0 : 4, webp)
    offset += 8 + length + (png ? 4 : length % 2)
    if (offset > file.size) throw new Error(invalidImage)
    if (png && kind === 'IDAT') break
    if (['acTL', 'fcTL', 'fdAT', 'ANIM', 'ANMF'].includes(kind)
      || (kind === 'VP8X' && length >= 1 && (chunk.getUint8(8) & 2))) throw new Error('暂不支持动画，请选择静态图片')
    if (png && kind === 'IHDR' && length === 13) size = [chunk.getUint32(8), chunk.getUint32(12)]
    if (webp && kind === 'VP8X' && length === 10) {
      size = [1 + (chunk.getUint32(12, true) & 0xffffff), 1 + (chunk.getUint32(14, true) >>> 8)]
    }
    if (webp && kind === 'VP8 ' && length >= 10) {
      size ??= [chunk.getUint16(14, true) & 0x3fff, chunk.getUint16(16, true) & 0x3fff]
    }
    if (webp && kind === 'VP8L' && length >= 5) {
      const bits = chunk.getUint32(9, true)
      size ??= [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)]
    }
  }
  if (!size) throw new Error(invalidImage)
  return size
}

function encode(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.92))
}

async function prepareImage(file: File, signal: AbortSignal): Promise<SelectedImage> {
  const [width, height] = await imageSize(file, signal)
  if (!width || !height) throw new Error(invalidImage)
  if (width * height > 24_000_000) throw new Error('原图不能超过 2400 万像素')
  const scale = Math.min(1, 1728 / Math.max(width, height), 1296 / Math.min(width, height))
  if (scale === 1 && file.size <= maxImageBytes) return { file }
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    signal.throwIfAborted()
    if (bitmap.width * bitmap.height !== width * height) throw new Error(invalidImage)
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器不支持画布')
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    bitmap = undefined
    let output = await encode(canvas, 'image/jpeg')
    signal.throwIfAborted()
    if (!output || output.size >= file.size) output = await encode(canvas, 'image/png')
    if (output && output.size && output.size < file.size && ['image/jpeg', 'image/png'].includes(output.type)) {
      const name = file.name.replace(/\.[^.]+$/, output.type === 'image/png' ? '.png' : '.jpg')
      return { file: new File([output], name, { type: output.type, lastModified: file.lastModified }) }
    }
  } catch {
    signal.throwIfAborted()
    if (file.size > maxImageBytes) throw new Error('浏览器未能压缩图片，请缩小至 10 MiB 内再试')
  } finally {
    bitmap?.close()
    canvas.width = canvas.height = 0
  }
  return { file, serverResize: true }
}

export async function prepareImages(selected: SelectedImage[], files: File[], signal: AbortSignal) {
  if (selected.length + files.length > 8) throw new Error('一次最多核对 8 张图片')
  if (files.some(file => !/\.(jpe?g|png|webp)$/i.test(file.name))) throw new Error(invalidImage)
  const result = [...selected]
  let total = selected.reduce((sum, image) => sum + image.file.size, 0)
  for (const file of files) {
    signal.throwIfAborted()
    try {
      const image = await prepareImage(file, signal)
      if (image.file.size > maxImageBytes) throw new Error('处理后单张图片不能超过 10 MiB')
      total += image.file.size
      if (total > maxBatchBytes) throw new Error('处理后图片总大小不能超过 32 MiB')
      result.push(image)
    } catch (error) {
      signal.throwIfAborted()
      throw new Error(file.name + '：' + (error instanceof Error ? error.message : '读取图片失败'))
    }
  }
  return result
}
