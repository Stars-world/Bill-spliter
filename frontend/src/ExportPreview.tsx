import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Download, LoaderCircle } from 'lucide-react'
import { exportPng, type ExportReport } from './exportPng'
import type { Notify } from './model'
import { Modal } from './ui'

type ImagePart = { url: string; width: number; height: number }
type Preview = { file: File; url: string; parts: ImagePart[] }

function WeChatIcon() {
  return <svg viewBox="0 0 32 32" aria-hidden="true" fill="white">
    <path d="M12.5 3C6.2 3 1 7.2 1 12.5c0 3 1.7 5.7 4.5 7.4l-1.1 3.8 4.2-2.2a14 14 0 0 0 3.4.5 9 9 0 0 1-.3-2.1c0-5.2 4.8-9.3 10.7-9.3l1.4.1C22.8 6.3 18.1 3 12.5 3Z" />
    <path d="M22.3 12C17.2 12 13 15.4 13 19.8s4.2 7.9 9.3 7.9c1.1 0 2.2-.2 3.2-.5l3.5 1.9-.9-3.1c2.2-1.5 3.4-3.7 3.4-6.2 0-4.4-4.1-7.8-9.2-7.8Z" />
    <g fill="currentColor"><circle cx="8.5" cy="10" r="1.5" /><circle cx="16.5" cy="10" r="1.5" />
      <circle cx="19" cy="18" r="1.25" /><circle cx="25.5" cy="18" r="1.25" /></g>
  </svg>
}

function QQIcon() {
  return <svg viewBox="0 0 32 32" aria-hidden="true" fill="white">
    <ellipse cx="10" cy="28.5" rx="6" ry="2.5" /><ellipse cx="22" cy="28.5" rx="6" ry="2.5" />
    <path d="M16 1C9.4 1 6 6.5 6 13 3.8 16.3 1.6 22 3 23.9c1 .8 2.4-1.1 3.2-2.5C7 26.4 11 29 16 29s9-2.6 9.8-7.6c.8 1.4 2.2 3.3 3.2 2.5C30.4 22 28.2 16.3 26 13 26 6.5 22.6 1 16 1Z" />
    <path d="M5 12q11 4 22 0" stroke="currentColor" strokeWidth="2.5" />
  </svg>
}

async function dimensions(blob: Blob) {
  const header = new DataView(await blob.slice(16, 24).arrayBuffer())
  return { width: header.getUint32(0), height: header.getUint32(4) }
}

function ExportPaper({ parts, title, onError }: { parts: ImagePart[]; title: string; onError: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const paper = ref.current!
    const dialog = paper.closest('dialog')!
    let scale = 1
    let distance = 0
    function zoom(factor: number, clientX: number, clientY: number) {
      const next = Math.max(1, Math.min(6, scale * factor))
      if (next === scale) return
      const before = paper.getBoundingClientRect()
      const left = paper.scrollLeft + clientX - before.left
      const top = clientY - before.top
      paper.style.setProperty('--zoom-width', next * 100 + '%')
      const after = paper.getBoundingClientRect()
      paper.scrollLeft = left * next / scale - (clientX - after.left)
      dialog.scrollTop += top * next / scale - (clientY - after.top)
      scale = next
    }
    function pinch(event: TouchEvent) {
      if (event.touches.length !== 2) { distance = 0; return }
      const [first, second] = event.touches
      const current = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)
      if (distance && event.type === 'touchmove') {
        event.preventDefault()
        zoom(current / distance, (first.clientX + second.clientX) / 2, (first.clientY + second.clientY) / 2)
      }
      distance = current
    }
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey) return
      event.preventDefault()
      zoom(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY)
    }
    paper.addEventListener('touchstart', pinch, { passive: true })
    paper.addEventListener('touchmove', pinch, { passive: false })
    paper.addEventListener('wheel', wheel, { passive: false })
    return () => {
      paper.removeEventListener('touchstart', pinch)
      paper.removeEventListener('touchmove', pinch)
      paper.removeEventListener('wheel', wheel)
    }
  }, [])
  return <div className="export-paper" ref={ref}>
    {parts.map((part, index) => <img key={part.url} src={part.url} width={part.width} height={part.height}
      alt={index ? '' : title + ' · 结果清单'} loading={index ? 'lazy' : 'eager'} onError={onError} />)}
  </div>
}

export function ExportPreview({ report, close, notify }: { report: ExportReport; close: () => void; notify: Notify }) {
  const mobile = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|Windows Phone/i.test(navigator.userAgent)
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [sharing, setSharing] = useState(false)

  useEffect(() => {
    let active = true
    const urls: string[] = []
    const createUrl = (blob: Blob) => {
      const url = URL.createObjectURL(blob)
      urls.push(url)
      return url
    }
    async function render() {
      const strips: Blob[] = []
      const file = await exportPng(report, strip => {
        if (!active) throw new DOMException('已关闭预览', 'AbortError')
        strips.push(strip)
      })
      if (!active) return
      const sizes = await Promise.all((strips.length ? strips : [file]).map(dimensions))
      if (!active) return
      const url = createUrl(file)
      const parts = sizes.map((size, index) => ({ ...size, url: strips.length ? createUrl(strips[index]) : url }))
      setPreview({ file, url, parts })
    }
    render().catch(error => { if (active) setError(error.message || '图片生成失败，请重试') })
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)) }
  }, [report])

  async function share(target: '微信' | 'QQ') {
    if (!preview || sharing) return
    const data = { files: [preview.file] }
    try {
      if (!navigator.share || !navigator.canShare?.(data)) {
        const reason = window.isSecureContext ? '当前浏览器不支持分享图片' : '局域网直接分享需要 HTTPS'
        notify(reason + '，请保存后从' + target + '发送。')
        return
      }
      setSharing(true)
      await navigator.share(data)
    } catch (error) {
      if ((error as Error).name !== 'AbortError') notify('未能分享图片，请保存后发送。')
    } finally { setSharing(false) }
  }

  const imageRatio = preview && preview.parts[0].width / preview.parts.reduce((sum, part) => sum + part.height, 0)
  return <Modal title="图片预览" frameless close={close}>
    <div className="export-canvas" role="region" aria-label="结果清单图片" tabIndex={0}
      style={{ '--image-ratio': imageRatio } as CSSProperties}>
      {error ? <div className="warning" role="alert">{error}</div>
        : preview ? <ExportPaper parts={preview.parts} title={report.title} onError={() => setError('预览加载失败，可直接保存原图。')} />
          : <div className="flex" role="status"><LoaderCircle className="spinner" />正在生成图片…</div>}
      {preview && <div className="export-tools" role="group" aria-label="图片操作">
        <a href={preview.url} download={preview.file.name} aria-label="保存到本地" title="保存到本地">
          <span className="save-image"><Download /></span>{mobile && '保存图片'}
        </a>
        {mobile && <>
          <button aria-label="分享到微信" disabled={sharing} onClick={() => share('微信')}>
            <span className="wechat"><WeChatIcon /></span>微信
          </button>
          <button aria-label="分享到 QQ" disabled={sharing} onClick={() => share('QQ')}>
            <span className="qq"><QQIcon /></span>QQ
          </button>
        </>}
      </div>}
    </div>
  </Modal>
}
