import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pointer } from 'lucide-react'

const firstAmount = '[data-person="小满"] .amount-bubble'
const swipeChips = '#item-0-1 .chip'
export const lessons = [
  ['members', '参与成员', '.project-settings', '点头像可以修改参与人员。'],
  ['add', '导入账单', '.import-button', '接下来我们点击右上角，导入新账单。'],
  ['import', '核对小票', '.receipt-review, .import-footer', '核对条目和金额，再导入账单。'],
  ['edit', '修改和拆分', '#item-0 .description, #item-0 .amount', '点名称或金额可以修改。四瓶果汁要分开算？点数量「× 4」拆分。'],
  ['sweep', '滑动多选', swipeChips, '点人名选中或取消。试试长按人名，再横向滑过另一个人名。'],
  ['allocate', '分配方式', '#item-1 .method', '不想均分？可以按比例分，或自定义每个人的金额。'],
  ['swap', '交换金额', firstAmount + ', [data-person="阿泽"]', '点气泡能改金额。把 10 元拖到阿泽那一行，避开气泡。'],
  ['merge', '合并金额', firstAmount + ', [data-person="阿泽"] .amount-bubble', '把小满的 20 元拖到阿泽的气泡上，合并成 30 元。'],
  ['filter', '筛选和导出', '.settlement .page-heading .btn.primary, .member-jump', '点人名隐藏或恢复明细。只导出可见成员。'],
] as const

type GuideProps = { page: number; feedback: string; previous?: () => void; next: (origin?: HTMLElement) => void; exit: () => void }
const controls = 'button, a, input, select, textarea, label, summary'
const pageOrigins: Partial<Record<typeof lessons[number][0], string>> = {
  add: '.import-button',
  import: '[data-tour="import-confirm"]',
  filter: '.settlement .page-heading .btn.primary',
}

function bounds(nodes: HTMLElement[]) {
  const rects = nodes.map(node => node.getBoundingClientRect())
  const left = Math.min(...rects.map(rect => rect.left)) - 5
  const right = Math.max(...rects.map(rect => rect.right)) + 5
  const top = Math.min(...rects.map(rect => rect.top)) - 5
  const bottom = Math.max(...rects.map(rect => rect.bottom)) + 5
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

type Box = ReturnType<typeof bounds>
function rounded({ left, right, top, bottom, width, height }: Box) {
  const radius = Math.min(14, width / 2, height / 2)
  return ['M', left + radius, top, 'H', right - radius, 'Q', right, top, right, top + radius,
    'V', bottom - radius, 'Q', right, bottom, right - radius, bottom, 'H', left + radius,
    'Q', left, bottom, left, bottom - radius, 'V', top + radius, 'Q', left, top, left + radius, top, 'Z'].join(' ')
}

function GuideLayer({ page, host, feedback, previous, next, exit }: GuideProps & { host: HTMLElement }) {
  const note = useRef<HTMLDivElement>(null)
  const [shapes, setShapes] = useState<Box[]>([])
  const [step, title, selector, description] = lessons[page]
  const drag = step === 'swap' || step === 'merge'
  const gesture = step === 'sweep' || drag
  const modal = host instanceof HTMLDialogElement
  const root = host.closest<HTMLElement>('.tutorial')!
  const forward = pageOrigins[step]
  function proceed() {
    if (gesture || root.dataset.turning || (!modal && root.querySelector('dialog[open]'))) return
    const button = forward ? host.querySelector<HTMLButtonElement>(forward) : null
    next(button ?? undefined)
  }
  const turnPage = useEffectEvent(proceed)
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (!modal && root.querySelector('dialog[open]')) return
    if (event.target instanceof Element && event.target.closest('input, textarea, select')) return
    if (document.querySelector('.peek') && event.key === 'Escape') return
    if (root.dataset.turning) { event.preventDefault(); return }
    if (event.key === 'Escape') exit()
    else if (event.key === 'ArrowLeft') previous?.()
    else if (!gesture && (event.key === 'ArrowRight' || ['Enter', ' '].includes(event.key) && !(event.target as Element).closest(controls))) proceed()
    else return
    event.preventDefault()
    event.stopPropagation()
  })
  useLayoutEffect(() => {
    const tip = note.current!
    let blankPress = false
    let reminder: Animation | undefined
    function targets() {
      return [...host.querySelectorAll<HTMLElement>(selector)].filter(node => node.getClientRects().length)
    }
    const locked = new Set<HTMLElement>()
    function lockOutside() {
      for (const control of host.querySelectorAll<HTMLElement>(controls)) {
        if (control.inert || control.closest('.tour-layer, .top, .peek') || (!modal && control.closest('dialog'))) continue
        if (control.closest(selector)) continue
        if (drag && control.matches('.bubble-edit')) continue
        control.inert = true
        locked.add(control)
      }
    }
    lockOutside()
    const footer = host.querySelector<HTMLElement>('.mobile-cart')
    function measure() {
      if (drag && host.querySelector('.bubble-edit')) return
      const nodes = targets()
      if (!nodes.length) return
      const width = document.documentElement.clientWidth
      const height = window.visualViewport?.height ?? window.innerHeight
      const tipHeight = tip.offsetHeight
      const anchor = nodes[0]
      const region = bounds(nodes)
      const body = anchor.closest('.dialog-body')
      if (body) {
        const box = body.getBoundingClientRect()
        if (region.top < box.top + 6 || region.bottom > box.bottom - 6) {
          body.scrollTop += region.top - box.top - (box.height - region.height) / 2
        }
      } else if (!modal) {
        const end = height - (footer?.offsetHeight ?? 0)
        if (step === 'import') {
          const overlap = anchor.getBoundingClientRect().bottom - nodes[1].getBoundingClientRect().top + 14
          if (overlap > 0) window.scrollBy(0, overlap)
        } else if (region.top < 10 || region.bottom > end - 10) {
          window.scrollBy(0, region.top - (end - region.height) / 2)
        }
      }
      const area = bounds(nodes)
      const boxes = step === 'sweep' ? [area] : nodes.map(node => bounds([node]))
      if (step === 'import') {
        const footerBox = boxes[1]
        const right = Math.min(width - 4, footerBox.right)
        const left = Math.max(4, footerBox.left)
        const bottom = Math.min(height - 4, footerBox.bottom)
        boxes[1] = { ...footerBox, left, right, bottom, width: right - left, height: bottom - footerBox.top }
      }
      if (step === 'swap') {
        const row = nodes[1].getBoundingClientRect()
        const bubble = nodes[1].querySelector('.amount-bubble')!.getBoundingClientRect()
        boxes[1] = { top: row.top + 2, bottom: row.bottom - 2, left: row.left + 2, right: row.right - 2,
          width: row.width - 4, height: row.height - 4 }
        boxes.push({ top: bubble.top - 4, bottom: bubble.bottom + 4, left: bubble.left - 4, right: bubble.right + 4,
          width: bubble.width + 8, height: bubble.height + 8 })
      }
      if (gesture) {
        const from = drag ? anchor.querySelector('svg')!.getBoundingClientRect() : anchor.getBoundingClientRect()
        const destination = step === 'sweep' ? nodes.filter(node => node.offsetTop === anchor.offsetTop).at(-1)! : nodes[1]
        const to = bounds([destination])
        const hand = tip.parentElement!.querySelector<HTMLElement>('.tour-drag')!
        const left = from.left + from.width / 2
        const top = from.top + from.height / 2
        const target = step === 'swap' ? (to.left + boxes[2].left) / 2 : to.left + to.width / 2
        hand.style.setProperty('--from-x', left + 'px')
        hand.style.setProperty('--from-y', top + 'px')
        hand.style.setProperty('--to-x', target + 'px')
        hand.style.setProperty('--to-y', (to.top + to.height / 2) + 'px')
      }
      setShapes(boxes)
      const center = area.left + area.width / 2
      const tipLeft = Math.max(10, Math.min(center - tip.offsetWidth / 2, width - tip.offsetWidth - 10))
      const under = area.bottom + 16
      const over = area.top - 16 - tipHeight
      const between = boxes.length === 2 && boxes[1].top - boxes[0].bottom >= tipHeight + 24
      const below = under + tipHeight <= height - 8 || over < 8 && height - area.bottom > area.top
      let tipTop = below ? under : over
      if (between) tipTop = (boxes[0].bottom + boxes[1].top - tipHeight) / 2
      tip.dataset.side = between ? 'detached' : below ? 'below' : 'above'
      tip.style.left = tipLeft + 'px'
      tip.style.top = Math.max(8, Math.min(tipTop, height - tipHeight - 8)) + 'px'
      tip.style.setProperty('--pin', Math.max(22, Math.min(tip.offsetWidth - 22, center - tipLeft)) + 'px')
    }
    function guard(event: Event) {
      const target = event.target
      if (!(target instanceof Element)) return
      if (root.dataset.turning) { event.preventDefault(); event.stopPropagation(); return }
      if (target.closest('.peek, .tour-layer button, .top a') || (!modal && target.closest('dialog'))) return
      const control = gesture && target.closest('[aria-disabled="true"]') ? null : target.closest(controls)
      const highlighted = control?.closest(selector)
      const advance = highlighted && forward && control?.matches(forward)
      const swapHole = step === 'swap' && target.closest('[data-person="阿泽"] .amount-bubble')
      if (event.type === 'pointerdown') blankPress = !control
      if (event.type !== 'cancel' && event.type !== 'drop' && event.type !== 'dragover') {
        if (highlighted && !advance && !swapHole) return
        if (drag && target.closest('.bubble-edit')) return
        if (event.type === 'pointerdown' && !swapHole) return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.type !== 'click' || (control && !advance)) return
      if (!gesture) return turnPage()
      if (!blankPress) return
      blankPress = false
      reminder?.cancel()
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      reminder = tip.animate(reduced ? { borderColor: ['#f58b34', '#bf520e', '#f58b34'] } : {
        transform: ['none', 'translateX(-5px) scale(.96)', 'translateX(5px) scale(1.02)',
          'translateX(-3px) scale(.99)', 'translateX(2px) scale(1.01)', 'none'],
      }, { duration: 360, easing: 'ease-out' })
    }
    function hold(event: TouchEvent) {
      if (event.cancelable && event.target instanceof Element && event.target.closest(step === 'sweep' ? swipeChips : firstAmount + ', [data-person="阿泽"] .amount-bubble')) {
        event.preventDefault()
      }
    }
    if (gesture) document.addEventListener('touchstart', hold, { capture: true, passive: false })
    const observer = new ResizeObserver(measure)
    const updates = new MutationObserver(records => {
      if (records.every(record => (record.target as Element).closest('.tour-layer, .bubble-flight'))) return
      lockOutside()
      if (drag) measure()
    })
    updates.observe(host, { childList: true, subtree: true })
    observer.observe(tip)
    targets().forEach(node => observer.observe(node))
    measure()
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    document.addEventListener('keydown', keydown, true)
    const blocked = ['pointerdown', 'click', 'drop', 'dragover', 'cancel']
    for (const type of blocked) document.addEventListener(type, guard, true)
    return () => {
      reminder?.cancel()
      locked.forEach(control => { control.inert = false })
      updates.disconnect()
      observer.disconnect()
      document.removeEventListener('touchstart', hold, true)
      window.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('resize', measure)
      document.removeEventListener('keydown', keydown, true)
      for (const type of blocked) document.removeEventListener(type, guard, true)
    }
  }, [step, host, root, selector, gesture, drag, modal, forward])
  return <div className="tour-layer" data-step={step} data-gesture={gesture || undefined}>
    <svg className="tour-shade" aria-hidden="true">
      <path className="tour-space" fillRule="evenodd" d={'M0 0 H10000 V10000 H0 Z ' + shapes.map(rounded).join(' ')} />
      {shapes.slice(0, 2).map((box, index) => <path key={index} className="tour-ring" d={rounded(box)} />)}
    </svg>
    {forward && <div className="tour-press" aria-hidden="true" />}
    {(gesture || forward) && <div className={'tour-hand ' + (gesture ? 'tour-drag' : 'tour-pointer')} aria-hidden="true"><Pointer /></div>}
    <div className="tour-tip" ref={note} role="status" aria-live="polite">
      <div className="tour-caption flex">
        <span>{page + 1} / {lessons.length}</span><strong>{title}</strong>
        <div className="push flex">
          {modal && <button type="button" className="tour-exit" onClick={exit}>退出</button>}
          {previous && <button type="button" className="tour-previous" onClick={previous}>上一步</button>}
        </div>
      </div>
      <p>{gesture && <span className="gesture-label">[交互]</span>}{(feedback || description).split(/(长按|避开气泡|合并)/).map((text, index) =>
        index % 2 ? <span className="red" key={index}>{text}</span> : text)}</p>
      {gesture ? <span className="tour-next">根据手势操作以继续</span>
        : <button className="tour-next" type="button" onClick={proceed}>点击空白处继续</button>}
    </div>
  </div>
}

export function TourGuide(props: GuideProps) {
  const [host, setHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const root = document.querySelector<HTMLElement>('.tutorial')!
    const step = lessons[props.page][0]
    const panel = step === 'swap' || step === 'merge'
    setHost(panel ? root.querySelector<HTMLDialogElement>('dialog[open]') ?? root : root)
  }, [props.page])
  return host && createPortal(<GuideLayer host={host} {...props} />, host)
}
