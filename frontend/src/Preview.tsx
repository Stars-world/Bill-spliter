import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import { Avatar, ShortName } from './ui'
import { partName, receiptName, yuan, type Bill } from './model'

type Surface = 'panel' | 'compact' | 'dialog'
type Anchor = { node: HTMLButtonElement; member?: string; title: string; surface?: Surface }

export function ItemTitle({ name, disabled, edit, info }: {
  name: string; disabled: boolean; edit: () => void; info: ReactNode
}) {
  const label = useRef<HTMLButtonElement>(null)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const button = label.current!
    const measure = () => {
      button.style.minWidth = '100%'
      const truncated = button.scrollHeight > button.clientHeight || button.scrollWidth > button.clientWidth
      button.style.removeProperty('min-width')
      setClipped(truncated)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(button.parentElement!)
    return () => observer.disconnect()
  }, [name])
  return <div className="item-title flex">
    <button ref={label} className="name-button" title={clipped ? name : undefined} disabled={disabled} onClick={edit}>{name}</button>
    {clipped && info}
  </div>
}

export function usePreview(bill: Bill, guided = false) {
  const [anchor, setAnchor] = useState<Anchor>()
  const timer = useRef<number>(0)
  const keep = () => window.clearTimeout(timer.current)
  const hide = () => { keep(); setAnchor(undefined) }
  const leave = () => { keep(); timer.current = window.setTimeout(hide, 150) }
  const show = (next: Anchor) => { keep(); setAnchor(next) }
  useEffect(() => {
    if (!anchor) return
    const dismiss = (event: Event) => {
      if (event.target instanceof Element && (event.target.closest('.peek') || anchor.node.contains(event.target))) return
      hide()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); hide() }
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', hide)
    return () => {
      keep()
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', hide)
    }
  }, [anchor])
  function info(title: string) {
    return <button className="info-button icon" type="button" aria-label={`查看全称：${title}`}
      onClick={event => anchor?.node === event.currentTarget ? hide() : show({ node: event.currentTarget, title })}
      onPointerLeave={event => { if (event.pointerType === 'mouse') leave() }} onBlur={leave}><Info /></button>
  }
  function person(member: string, surface: Surface) {
    const showName = surface !== 'compact' || bill.project.members.some(name => name !== member && [...name][0] === [...member][0])
    const preview = (node: HTMLButtonElement) => show({ member, title: member, node, surface })
    return <button key={member} aria-label={`查看${member}的明细`} aria-expanded={member === anchor?.member && surface === anchor.surface}
      onPointerEnter={event => { if (!guided && event.pointerType === 'mouse') preview(event.currentTarget) }}
      onPointerMove={guided ? event => {
        if (event.pointerType === 'mouse' && anchor?.node !== event.currentTarget && matchMedia('(hover: hover)').matches) preview(event.currentTarget)
      } : undefined}
      onPointerLeave={event => { if (event.pointerType === 'mouse') leave() }}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) preview(event.currentTarget) }}
      onBlur={leave} onClick={event => {
        const pointer = 'pointerType' in event.nativeEvent && event.nativeEvent.pointerType
        const tap = pointer === 'touch' || pointer === 'pen' || !window.matchMedia('(hover: hover)').matches
        if (anchor?.node === event.currentTarget && tap) hide()
        else preview(event.currentTarget)
      }}>
      <Avatar name={member} />{showName && <ShortName name={member} peers={bill.project.members} />}
      <strong className="push">{yuan(bill.result.totals[member])}</strong>
    </button>
  }
  function render() {
    const member = anchor?.member
    return anchor && <Bubble anchor={anchor} keep={keep} leave={leave}>
      {member ? <MemberPeek bill={bill} name={member} /> : anchor.title}
    </Bubble>
  }
  return { member: anchor?.surface === 'dialog' ? undefined : anchor?.member, info, person, render, hide }
}

function Bubble({ anchor, children, keep, leave }: { anchor: Anchor; children: ReactNode; keep: () => void; leave: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current!
    const rect = anchor.node.getBoundingClientRect()
    const width = element.offsetWidth
    const height = element.offsetHeight
    const side = anchor.member && rect.left > width + 32 && !anchor.node.closest('.mobile-cart')
    const left = side ? rect.left - width - 12 : rect.left + (rect.width - width) / 2
    const top = side ? rect.top + (rect.height - height) / 2 : rect.top > height + 20 ? rect.top - height - 8 : rect.bottom + 8
    element.style.left = `${Math.max(10, Math.min(left, window.innerWidth - width - 10))}px`
    element.style.top = `${Math.max(10, Math.min(top, window.innerHeight - height - 10))}px`
    element.scrollTop = 0
  }, [anchor])
  return createPortal(<div ref={ref} className={'peek' + (anchor.member ? ' member-peek' : '')} role="tooltip"
    onPointerEnter={keep} onPointerLeave={event => { if (event.pointerType === 'mouse') leave() }}>{children}</div>,
  anchor.node.closest('dialog') || document.body)
}

function MemberPeek({ bill, name }: { bill: Bill; name: string }) {
  const grouped = bill.project.receipts.length > 1
  const rows = bill.project.items.flatMap((item, index) => bill.result.rows[index].parts.flatMap(({ amount, allocations }, position) =>
    Object.hasOwn(allocations, name) ? [{ title: partName(item, position), amount, allocated: allocations[name], receipt: receiptName(item), coupon: item.coupon }] : []))
  return <>
    <header className="flex"><Avatar name={name} /><strong>{name}</strong><strong className="push">{yuan(bill.result.totals[name])}</strong></header>
    {rows.length ? rows.map(({ title, amount, allocated, receipt, coupon }, index) => <div key={index} className="peek-row flex">
      <span>{grouped && <span className="muted">{receipt} · </span>}{title}<span className="peek-price" aria-label={`条目金额 ${yuan(amount)}`}>{yuan(amount)}</span></span>
      <strong className={coupon ? 'push red' : 'push'} aria-label={`分摊金额 ${yuan(allocated)}`}>{yuan(allocated)}</strong>
    </div>) : <div className="peek-row muted">未参与分摊</div>}
  </>
}
