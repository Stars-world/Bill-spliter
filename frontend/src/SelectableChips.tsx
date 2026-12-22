import { useRef, type PointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

type Sweep = {
  pointer: number; left: number; top: number; select: boolean; seen: Set<HTMLElement>; scope: Element
  first: HTMLElement; started: number; dragging: boolean
}

const enabled = '.selectable-chips > button.chip[aria-pressed]:enabled'
const holdTime = 250
const dragThreshold = 10

function visit(sweep: Sweep, button: HTMLElement | null) {
  if (!button || sweep.seen.has(button) || !sweep.scope.contains(button)) return
  sweep.seen.add(button)
  if ((button.getAttribute('aria-pressed') === 'true') !== sweep.select) flushSync(() => button.click())
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    button.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(.93)', offset: .24 },
      { transform: 'scale(1.05)', offset: .62 }, { transform: 'scale(1)' }], { duration: 225, easing: 'ease-out' })
  }
}

export function SelectableChips({ children, fixed = false, practiceSweep }: {
  children: ReactNode; fixed?: boolean; practiceSweep?: (success: boolean) => void
}) {
  const active = useRef<Sweep | undefined>(undefined)
  if (fixed) return <div className="chips">{children}</div>
  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || active.current) return
    const button = (event.target as Element).closest<HTMLElement>(enabled)
    if (!button) return
    button.setPointerCapture(event.pointerId)
    const area = !practiceSweep && button.closest('.assignment') && button.closest('.item-list')
    active.current = { pointer: event.pointerId, left: event.clientX, top: event.clientY,
      first: button, started: event.timeStamp, dragging: false,
      select: button.getAttribute('aria-pressed') !== 'true', seen: new Set(), scope: area || event.currentTarget }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const sweep = active.current
    if (!sweep || event.pointerId !== sweep.pointer) return
    const dx = event.clientX - sweep.left
    const dy = event.clientY - sweep.top
    const distance = Math.hypot(dx, dy)
    if (!sweep.dragging) {
      if (distance < dragThreshold) return
      if (event.timeStamp - sweep.started < holdTime || Math.abs(dx) < Math.abs(dy) * 1.4) {
        active.current = undefined
        practiceSweep?.(false)
        return
      }
      sweep.dragging = true
      visit(sweep, sweep.first)
    }
    const steps = Math.ceil(distance / 8)
    for (let step = 1; step <= steps; step++) {
      const target = document.elementFromPoint(sweep.left + dx * step / steps, sweep.top + dy * step / steps)
      const button = target?.closest<HTMLElement>(enabled)
      if (button && (sweep.scope === event.currentTarget || button.closest('.assignment'))) visit(sweep, button)
    }
    sweep.left = event.clientX
    sweep.top = event.clientY
  }
  function cancel(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== active.current?.pointer) return
    active.current = undefined
    practiceSweep?.(false)
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    move(event)
    const sweep = active.current
    if (!sweep || event.pointerId !== sweep.pointer) return
    if (!sweep.dragging && event.timeStamp - sweep.started < holdTime) visit(sweep, sweep.first)
    else if (practiceSweep) practiceSweep(sweep.seen.size >= 2)
    active.current = undefined
  }
  return <div className="chips selectable-chips" onPointerDown={start} onPointerMove={move}
    onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onContextMenu={event => { if (active.current) event.preventDefault() }}
    onClickCapture={event => { if (event.detail > 0) event.stopPropagation() }}>
    {children}
  </div>
}
