import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { CircleCheck, Download, LoaderCircle, Pointer, X } from 'lucide-react'
import { getExportImage, renderExport } from './exportCache'
import type { ExportReport } from './exportPng'
import { api, type Bill, type RecordInfo } from './model'
import { Modal } from './ui'

type ImagePart = { url: string; width: number; height: number }
type Preview = { file: File; url: string; image?: ImagePart; strips: ImagePart[] }
type Point = { x: number; y: number }
type Gesture = Point & { distance: number }

const appleTouch = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

async function dimensions(blob: Blob) {
  const header = new DataView(await blob.slice(16, 24).arrayBuffer())
  return { width: header.getUint32(0), height: header.getUint32(4) }
}

function inlineImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function ExportPaper({ parts, title, onError }: { parts: ImagePart[]; title: string; onError: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const paper = ref.current!
    const canvas = paper.parentElement!
    const dialog = paper.closest('dialog')!
    let scale = 1
    let previous: Gesture | undefined
    let tap: { x: number; y: number; time: number } | undefined
    function zoom(factor: number, anchor: Point, destination = anchor) {
      const next = scale * factor <= 1.001 ? 1 : Math.min(6, scale * factor)
      if (next === 1 && scale === 1) return
      const before = paper.getBoundingClientRect()
      canvas.style.setProperty('--zoom', String(next))
      canvas.toggleAttribute('data-zoomed', next > 1)
      const after = paper.getBoundingClientRect()
      const ratio = after.width / before.width
      dialog.scrollLeft += after.left + (anchor.x - before.left) * ratio - destination.x
      dialog.scrollTop += after.top + (anchor.y - before.top) * ratio - destination.y
      scale = next
    }
    function pinch(event: TouchEvent) {
      if (event.type === 'touchstart') {
        const finger = event.touches[0]
        tap = scale > 1 && event.touches.length === 1 && paper.contains(event.target as Node)
          ? { x: finger.clientX, y: finger.clientY, time: event.timeStamp } : undefined
      }
      if (event.touches.length !== 2) { previous = undefined; return }
      const [first, second] = event.touches
      const current = {
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
        distance: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
      }
      if (previous?.distance && event.type === 'touchmove') {
        if (event.cancelable) event.preventDefault()
        zoom(current.distance / previous.distance, previous, current)
      }
      previous = current
    }
    function finish(event: TouchEvent) {
      previous = undefined
      const start = tap
      tap = undefined
      if (!start || event.type === 'touchcancel' || event.timeStamp - start.time > 300) return
      const finger = event.changedTouches[0]
      if (Math.hypot(finger.clientX - start.x, finger.clientY - start.y) > 8) return
      if (event.cancelable) event.preventDefault()
      zoom(0, start)
    }
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey) return
      event.preventDefault()
      zoom(Math.exp(-event.deltaY * 0.01), event)
    }
    function fit(event: MouseEvent) {
      if (scale > 1) zoom(0, event)
    }
    dialog.addEventListener('touchstart', pinch, { passive: true })
    dialog.addEventListener('touchmove', pinch, { passive: false })
    dialog.addEventListener('touchend', finish, { passive: false })
    dialog.addEventListener('touchcancel', finish, { passive: true })
    paper.addEventListener('wheel', wheel, { passive: false })
    paper.addEventListener('click', fit)
    return () => {
      dialog.removeEventListener('touchstart', pinch)
      dialog.removeEventListener('touchmove', pinch)
      dialog.removeEventListener('touchend', finish)
      dialog.removeEventListener('touchcancel', finish)
      paper.removeEventListener('wheel', wheel)
      paper.removeEventListener('click', fit)
    }
  }, [])
  const nativeImageMenu = appleTouch && parts.length === 1
  return <div className="export-paper" ref={ref} data-native-image-menu={nativeImageMenu || undefined}>
    {parts.map((part, index) => <img key={part.url} src={part.url} width={part.width} height={part.height}
      inputMode={nativeImageMenu ? 'none' : undefined} tabIndex={nativeImageMenu ? -1 : undefined}
      onFocus={nativeImageMenu ? event => event.currentTarget.blur() : undefined}
      onBeforeInput={event => event.preventDefault()} onPaste={event => event.preventDefault()} onCut={event => event.preventDefault()}
      onDrop={event => event.preventDefault()}
      alt={index ? '' : title + ' · 结果清单'} loading={index ? 'lazy' : 'eager'} onError={onError} />)}
  </div>
}

export function ExportPreview({ source, report, close, onUpdated, onComplete }: {
  source?: RecordInfo; report: ExportReport; close: () => void; onUpdated: (bill: Bill) => void; onComplete?: () => void
}) {
  const mobile = appleTouch || /Android|Mobile|HarmonyOS|Windows Phone/i.test(navigator.userAgent)
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    const urls: string[] = []
    const createUrl = (blob: Blob) => {
      const url = URL.createObjectURL(blob)
      urls.push(url)
      return url
    }
    async function render() {
      const image = source ? await getExportImage(source, report, signal) : await renderExport(report, signal)
      if (!image) {
        if (!source) return
        const latest = await api<Bill>(`projects/${source.id}`, 'GET', undefined, signal)
        if (latest.id !== source.id) throw new Error('账单信息不一致，请刷新后重试')
        if (!signal.aborted) onUpdated(latest)
        return
      }
      const { file, strips } = image
      const size = await dimensions(file)
      const sizes = await Promise.all(strips.map(dimensions))
      const useOriginal = !strips.length || size.height <= 16_384
      const inline = mobile && file.size <= 32 * 1024 * 1024 ? await inlineImage(file).catch(() => undefined) : undefined
      if (signal.aborted) return
      const url = inline ?? createUrl(file)
      setPreview({ file, url, image: useOriginal ? { ...size, url } : undefined,
        strips: sizes.map((part, index) => ({ ...part, url: createUrl(strips[index]) })) })
    }
    render().catch(error => {
      if (!signal.aborted) setError(error.message || '图片生成失败，请重试')
    })
    return () => { request.abort(); urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [source, report, mobile, onUpdated])

  function previewFailed() {
    if (preview?.image && preview.strips.length) setPreview({ ...preview, image: undefined })
    else setError('预览加载失败')
  }
  function dismiss() {
    onComplete?.()
    close()
  }
  const parts = preview?.image ? [preview.image] : preview?.strips
  const imageRatio = parts && parts[0].width / parts.reduce((sum, part) => sum + part.height, 0)
  return <Modal title="图片预览" frameless close={dismiss}>
    <button className="export-close" type="button" aria-label="关闭图片预览" title="关闭图片预览" onClick={dismiss}><X /></button>
    <div className="export-canvas" role="region" aria-label="结果清单图片" tabIndex={0}
      style={{ '--image-ratio': imageRatio } as CSSProperties}
      data-strips={preview && !preview.image ? '' : undefined}>
      {preview && !error && onComplete && <div className="practice-note flex" role="status">
        <CircleCheck /><span>教程完成！你可以继续操作，返回全部账单后自动重置。</span>
      </div>}
      {preview && !error && (mobile || !preview.image) && <div className="export-hint" role="status">
        {preview.image ? <><Pointer />长按图片保存或分享</> : '请用下载图标保存完整长图'}
      </div>}
      {error ? <div className="warning" role="alert">{error}{preview && '，可下载原图'}</div>
        : parts ? <ExportPaper parts={parts} title={report.title} onError={previewFailed} />
          : <div className="flex" role="status"><LoaderCircle className="spinner" />正在生成图片…</div>}
      {preview && <div className="export-anchor">
        <a className="export-tools" href={preview.url} download={preview.file.name}
          aria-label="保存到本地" title="保存到本地"><Download aria-hidden="true" /></a>
      </div>}
    </div>
  </Modal>
}
