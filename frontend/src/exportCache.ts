import { exportPng, type ExportReport } from './exportPng'
import { api, type RecordInfo } from './model'

type ExportImage = { file: File; strips: Blob[]; bytes: number }

const byteLimit = 32 * 1024 * 1024
const images = new Map<string, ExportImage>()
let cachedBytes = 0

async function isCurrent(source: RecordInfo, signal: AbortSignal) {
  const latest = await api<RecordInfo>(`projects/${source.id}/version`, 'GET', undefined, signal).catch(error => {
    if (error instanceof TypeError) throw new Error('无法核对账单版本，请检查网络后重试')
    throw error
  })
  signal.throwIfAborted()
  if (latest.id !== source.id || !Number.isInteger(latest.version) || !latest.updated) {
    throw new Error('账单版本信息异常，请刷新后重试')
  }
  return latest.version === source.version && latest.updated === source.updated
}

export async function renderExport(report: ExportReport, signal: AbortSignal) {
  const strips: Blob[] = []
  const file = await exportPng(report, strip => {
    signal.throwIfAborted()
    strips.push(strip)
  })
  signal.throwIfAborted()
  return { file, strips }
}

export async function getExportImage(source: RecordInfo, report: ExportReport, signal: AbortSignal) {
  const selection = report.members.map(member => member.index)
  const key = JSON.stringify([source.id, source.version, source.updated, selection, !!report.partial])
  if (!await isCurrent(source, signal)) return
  const cached = images.get(key)
  if (cached) {
    images.delete(key)
    images.set(key, cached)
    return cached
  }

  const { file, strips } = await renderExport(report, signal)
  if (!await isCurrent(source, signal)) return

  const bytes = strips.reduce((total, strip) => total + strip.size, file.size)
  const image = { file, strips, bytes }
  if (bytes > byteLimit || images.has(key)) return image
  for (const [oldest, entry] of images) {
    if (cachedBytes + bytes <= byteLimit) break
    images.delete(oldest)
    cachedBytes -= entry.bytes
  }
  images.set(key, image)
  cachedBytes += bytes
  return image
}
