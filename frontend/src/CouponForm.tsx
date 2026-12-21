import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Allocation } from './Allocation'
import { MemberButtons } from './ItemForms'
import { couponLabel, couponModes, emptyPart, receiptName, type Item, type Shares } from './model'
import { asInput, decimalInput } from './pricing'
import { PriceInput } from './PriceFields'
import { Actions, Modal } from './ui'

type Props = {
  item?: Item; receipts: string[]; members: string[]; busy: boolean; close: () => void
  submit: (item: Item) => void; remove?: () => void
}

export function CouponForm({ item, receipts, members, busy, close, submit, remove }: Props) {
  const saved = item?.parts[0]
  const [name, setName] = useState(item?.name || '')
  const [amount, setAmount] = useState(item?.price.replace(/^-/, '') || '')
  const [receipt, setReceipt] = useState(item ? receiptName(item) : receipts.at(-1) || '账目 1')
  const [note, setNote] = useState(item?.note || '')
  const [manual, setManual] = useState(saved?.mode === 'manual')
  const [shares, setShares] = useState<Shares>(() => saved?.mode === 'manual' ? saved.shares : Object.fromEntries(members.map(person => [person, 1])))
  const [allocating, setAllocating] = useState(false)
  const error = amount && (!/^\d{1,8}(?:\.\d{1,2})?$/.test(decimalInput(amount)) || Number(amount) <= 0)
    ? '须大于 0，最多两位小数' : ''
  const disabled = !amount || !!error || (manual && !Object.keys(shares).length)
  const cents = Math.round(Number(amount) * 100)
  const part = { ...emptyPart('1'), note: saved?.note || '' }
  if (manual) {
    part.mode = 'manual'
    part.shares = shares
    part.locked = Object.fromEntries(Object.entries(saved?.locked || {}).filter(([person]) => Object.hasOwn(shares, person)))
  } else part.mode = 'spend'
  const next: Item = {
    name: name.trim() || '优惠券', coupon: true, price: asInput(-cents), receipt, note: note.trim(),
    adjustment: false, quantity: '1', discount: '', parts: [part],
  }
  if (allocating) return <Allocation name={next.name} part={part} members={members} busy={busy} manualStep
    result={{ amount: -cents, allocations: {}, basis: {} }} close={() => setAllocating(false)}
    submit={edited => submit({ ...next, parts: [edited] })} />
  return <Modal title={item ? '编辑优惠券' : '添加优惠券'} close={close}>
    <form onSubmit={event => {
      event.preventDefault()
      if (disabled || busy) return
      if (manual) setAllocating(true)
      else submit(next)
    }}>
      <div className="dialog-body">
        {receipts.length > 1 && <label className="receipt-select">所属账目<select aria-label="所属账目" value={receipt} onChange={event => setReceipt(event.target.value)}>
          {receipts.map(title => <option key={title}>{title}</option>)}
        </select></label>}
        <div className="two-columns">
          <label>优惠券名称<input maxLength={80} placeholder="优惠券" value={name} onChange={event => setName(event.target.value)} /></label>
          <PriceInput label="优惠金额（元）" data-initial inputMode="decimal" required error={error} placeholder="0.00" value={amount}
            onChange={event => setAmount(event.target.value.trim())} />
        </div>
        <div className="segments" aria-label="优惠券分配方式">{couponModes.map(mode =>
          <button type="button" key={mode} aria-pressed={manual === (mode === 'manual')} onClick={() => setManual(mode === 'manual')}>
            {couponLabel[mode]}
          </button>)}</div>
        {manual && (members.length ? <MemberButtons members={members} shares={shares} toggle={person => {
          const nextShares = { ...shares }
          if (Object.hasOwn(shares, person)) delete nextShares[person]
          else nextShares[person] = 1
          setShares(nextShares)
        }} /> : <div className="warning">请先在账单中添加成员。</div>)}
        <label>备注<input maxLength={200} placeholder="选填" value={note} onChange={event => setNote(event.target.value)} /></label>
      </div>
      <Actions close={close} ok={manual ? '分配金额' : item ? '保存' : '添加'} disabled={disabled} busy={busy}>
        {remove && <button className="plain red remove-item" type="button" aria-label="删除此优惠券" title="删除此优惠券" disabled={busy} onClick={remove}><Trash2 /></button>}
      </Actions>
    </form>
  </Modal>
}
