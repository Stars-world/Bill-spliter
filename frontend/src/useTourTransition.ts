import { useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'

export function useTourTransition(advance: () => void, paused: boolean) {
  const root = useRef<HTMLDivElement>(null)
  const pending = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => pending.current?.abort(), [paused])

  async function next(button?: HTMLElement) {
    const container = root.current
    if (!container || paused || pending.current) return
    if (!button || matchMedia('(prefers-reduced-motion: reduce)').matches) return advance()
    const tip = container.querySelector<HTMLElement>('.tour-tip')
    const hand = container.querySelector<HTMLElement>('.tour-pointer')
    const cue = container.querySelector<HTMLElement>('.tour-press')
    if (!tip || !hand || !cue) return advance()
    const request = new AbortController()
    pending.current = request
    const html = document.documentElement
    const rect = button.getBoundingClientRect()
    const start = `inset(${rect.top}px calc(100% - ${rect.right}px) calc(100% - ${rect.bottom}px) ${rect.left}px round 10px)`
    const bubble = tip.getBoundingClientRect()
    const left = bubble.left + bubble.width / 2
    const top = bubble.top + bubble.height / 2
    const travel = `translate(${rect.left + rect.width / 2 - left}px, ${rect.top + rect.height / 2 - top}px)`
    Object.assign(hand.style, { left: left + 'px', top: top + 'px' })
    Object.assign(cue.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' })
    container.dataset.turning = 'press'
    const tap = hand.animate([
      { opacity: 0, transform: 'scale(.45)', offset: .12 },
      { opacity: 1, transform: 'scale(1.12)', offset: .27, easing: 'ease-in-out' },
      { opacity: 1, transform: travel + ' scale(1)', offset: .7, easing: 'ease-out' },
      { opacity: 1, transform: travel + ' scale(.72)', offset: .82 },
      { opacity: 1, transform: travel + ' scale(1.06)', offset: .94 },
      { opacity: 0, transform: travel + ' scale(1)' },
    ], { duration: 900, fill: 'both' })
    request.signal.addEventListener('abort', () => tap.cancel())
    try {
      await tap.finished.catch(() => {})
      if (request.signal.aborted) return
      html.style.setProperty('--tour-origin', start)
      const update = () => {
        if (request.signal.aborted) return
        container.dataset.turning = 'open'
        flushSync(advance)
      }
      if (document.startViewTransition) {
        html.dataset.tourTransition = ''
        const transition = document.startViewTransition(update)
        request.signal.addEventListener('abort', () => transition.skipTransition())
        await transition.finished
      } else {
        update()
        const panel = container.querySelector('dialog[open]') ?? container
        await panel.animate({ clipPath: [start, 'inset(0 round 0px)'] }, { duration: 380, easing: 'ease-out' }).finished.catch(() => {})
      }
    } finally {
      tap.cancel()
      delete container.dataset.turning
      delete html.dataset.tourTransition
      html.style.removeProperty('--tour-origin')
      pending.current = null
    }
  }
  return { root, next }
}
