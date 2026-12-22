import type { Destination, Source } from './allocationDraft'
import type { Mode } from './model'

export type BubbleDrag = {
  source: Source; pointer: number; touch: boolean; moved: boolean
  left: number; top: number; offsetX: number; offsetY: number; width: number
  contact?: Contact
}

type Contact = {
  target: Destination; row: HTMLElement; bubble: HTMLButtonElement; snapped: boolean
  distanceX: number; distanceY: number; resistanceX: number; resistanceY: number
}

export function bubbleContact(drag: BubbleDrag, mode: Mode, left: number, top: number, canReturn: boolean): Contact | undefined {
  const { source, touch, contact: previous } = drag
  const element = document.elementFromPoint(left, top)
  let row = element?.closest<HTMLElement>('.allocation-row[data-person], .balance-line')
  if (!row || row.dataset.person === source.person) return
  if (previous && previous.row !== row && previous.row.isConnected && previous.row.parentElement === row.parentElement) {
    const bounds = previous.row.getBoundingClientRect()
    const tolerance = touch ? 7 : 4
    if (top >= bounds.top - tolerance && top <= bounds.bottom + tolerance) row = previous.row
  }
  const person = row.dataset.person ?? null
  if (person === null && !canReturn) return
  const bubble = row.querySelector<HTMLButtonElement>('[data-bubble]')
  if (!bubble) return
  const box = bubble.getBoundingClientRect()
  const sticky = previous?.bubble === bubble && previous.snapped
  const padding = touch ? 4 : 2
  const outsideX = left - Math.max(box.left, Math.min(box.right, left))
  const outsideY = top - Math.max(box.top, Math.min(box.bottom, top))
  const gap = Math.max(Math.abs(outsideX), Math.abs(outsideY)) - padding
  const snapped = !element?.closest('.stepper .icon') && gap <= (sticky ? 7 : 0)
  if (person === null && !snapped) return
  const merge = source.kind === 'balance' || (mode !== 'equal' && snapped)
  const pressure = mode === 'equal' || snapped ? 0 : Math.max(0, 1 - Math.max(gap, 0) / 18) ** 2
  const resistance = pressure * 5 / Math.max(1, Math.hypot(outsideX, outsideY))
  return {
    target: { person, merge }, row, bubble, snapped,
    distanceX: box.left + box.width / 2 - left - drag.offsetX,
    distanceY: box.top + box.height / 2 - top - drag.offsetY,
    resistanceX: outsideX * resistance, resistanceY: outsideY * resistance,
  }
}
