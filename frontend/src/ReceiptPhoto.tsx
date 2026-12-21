import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Expand, LoaderCircle, Minus, Plus, X } from 'lucide-react'
import { Modal } from './ui'

type Point = { clientX: number; clientY: number }
const fitted = { scale: 1, left: 0, top: 0 }
const maxScale = 12

function gesture(points: Map<number, Point>) {
  const [first, second = first] = points.values()
  return {
    clientX: (first.clientX + second.clientX) / 2,
    clientY: (first.clientY + second.clientY) / 2,
    distance: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
  }
}

function PhotoViewer({ src, label, legacy, close }: { src: string; label: string; legacy?: boolean; close: () => void }) {
  const frame = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const tap = useRef<Point | null>(null)
  const [ratio, setRatio] = useState(0)
  const [view, setView] = useState(fitted)
  const [failed, setFailed] = useState(false)

  function transform(factor: number, anchor?: Point, destination = anchor) {
    const image = picture.current
    if (!image?.naturalWidth) return
    const rect = frame.current!.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    const width = image.offsetWidth
    const height = image.offsetHeight
    setView(current => {
      const scale = Math.min(maxScale, Math.max(1, current.scale * factor))
      if (scale === 1) return fitted
      const zoom = scale / current.scale
      const left = ((destination?.clientX ?? centerX) - centerX) + (current.left + centerX - (anchor?.clientX ?? centerX)) * zoom
      const top = ((destination?.clientY ?? centerY) - centerY) + (current.top + centerY - (anchor?.clientY ?? centerY)) * zoom
      const limitX = Math.max(0, (width * scale - rect.width) / 2)
      const limitY = Math.max(0, (height * scale - rect.height) / 2)
      return { scale, left: Math.max(-limitX, Math.min(limitX, left)), top: Math.max(-limitY, Math.min(limitY, top)) }
    })
  }

  useEffect(() => {
    const area = frame.current!
    function zoom(event: WheelEvent) {
      event.preventDefault()
      transform(Math.exp(-Math.sign(event.deltaY) * 0.18), event)
    }
    const resize = new ResizeObserver(() => setView(fitted))
    resize.observe(area)
    area.addEventListener('wheel', zoom, { passive: false })
    return () => { resize.disconnect(); area.removeEventListener('wheel', zoom) }
  }, [])

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return
    tap.current = pointers.current.size ? null : event
    pointers.current.set(event.pointerId, event)
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const points = pointers.current
    if (!points.has(event.pointerId)) return
    if (tap.current && Math.hypot(event.clientX - tap.current.clientX, event.clientY - tap.current.clientY) < 5) return
    tap.current = null
    const before = gesture(points)
    points.set(event.pointerId, event)
    const after = gesture(points)
    transform(before.distance ? after.distance / before.distance : 1, before, after)
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    const tapped = !!tap.current
    tap.current = null
    if (!tapped || event.type !== 'pointerup') return
    const image = picture.current!
    if (document.elementFromPoint(event.clientX, event.clientY) !== image) close()
    else if (view.scale > 1) setView(fitted)
    else transform(Math.max(2, frame.current!.clientWidth / image.offsetWidth), event)
  }

  return <Modal title="账单图片预览" frameless close={close}>
    <div className="receipt-viewer" ref={frame} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {failed ? <span role="alert">图片加载失败</span> : <>
        {!ratio && <LoaderCircle className="spinner" aria-label="正在加载图片" />}
        <img ref={picture} src={src} alt={label} draggable={false} onError={() => setFailed(true)}
          onLoad={({ currentTarget }) => setRatio(currentTarget.naturalWidth / currentTarget.naturalHeight)}
          style={{ width: 'min(100%, ' + ratio * 100 + 'cqh)', cursor: view.scale > 1 ? 'grab' : 'zoom-in',
            transform: 'translate(' + view.left + 'px, ' + view.top + 'px) scale(' + view.scale + ')' }} />
      </>}
    </div>
    {legacy && <span className="legacy-photo">历史记录仅保留预览图</span>}
    <button className="photo-close" aria-label="关闭预览" title="关闭预览" onClick={close}><X /></button>
    {!!ratio && <div className="photo-zoom flex" role="group" aria-label="图片缩放">
      <button title="缩小" disabled={view.scale <= 1} onClick={() => transform(1 / 1.5)}><Minus /></button>
      <button title="适应屏幕" onClick={() => setView(fitted)}>{Math.round(view.scale * 100)}%</button>
      <button title="放大" disabled={view.scale >= maxScale} onClick={() => transform(1.5)}><Plus /></button>
    </div>}
  </Modal>
}

export function ReceiptPhoto({ label, thumbnail, preview = thumbnail, legacy }: { label: string; thumbnail: string; preview?: string; legacy?: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <button className="receipt-thumb" onClick={() => setOpen(true)} title="全屏预览" aria-label={label} aria-haspopup="dialog">
      <img src={thumbnail} alt="" /><Expand />
    </button>
    {open && <PhotoViewer src={preview} label={label} legacy={legacy} close={() => setOpen(false)} />}
  </>
}
