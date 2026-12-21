import { Zlib } from 'fflate'

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

function pngChunk(type: 'IHDR' | 'IDAT' | 'IEND', data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, data.length)
  bytes.set(new TextEncoder().encode(type), 4)
  bytes.set(data, 8)
  let crc = 0xffffffff
  for (let offset = 4; offset < bytes.length - 4; offset++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[offset]) & 255]
  }
  view.setUint32(bytes.length - 4, ~crc)
  return bytes
}

export function longPng(width: number, height: number) {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 2], 8)
  const chunks: BlobPart[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header)]
  const compression = new Zlib({ level: 3 }, data => {
    if (data.length) chunks.push(pngChunk('IDAT', data))
  })
  const stride = 1 + width * 3
  const rows = new Uint8Array(stride * 128)
  let written = 0
  let lastYield = performance.now()
  async function append(context: CanvasRenderingContext2D, rowCount: number) {
    if (rowCount > context.canvas.height || written + rowCount > height) throw new Error('长图高度不符，请重新导出')
    for (let top = 0; top < rowCount; top += 128) {
      const count = Math.min(rowCount - top, 128)
      const pixels = context.getImageData(0, top, width, count).data
      let source = 0
      let destination = 0
      for (let row = 0; row < count; row++) {
        rows[destination++] = 0
        for (let column = 0; column < width; column++) {
          rows[destination++] = pixels[source]
          rows[destination++] = pixels[source + 1]
          rows[destination++] = pixels[source + 2]
          source += 4
        }
      }
      written += count
      compression.push(rows.subarray(0, destination), written === height)
      if (performance.now() - lastYield > 40) {
        await new Promise(resolve => window.setTimeout(resolve, 0))
        lastYield = performance.now()
      }
    }
  }
  function finish() {
    if (written !== height) throw new Error('长图内容不完整，请重新导出')
    chunks.push(pngChunk('IEND', new Uint8Array()))
    return new Blob(chunks, { type: 'image/png' })
  }
  return { append, finish }
}
