import { useState } from 'react'
import { CircleCheck, ListChecks, Pencil, Undo2 } from 'lucide-react'
import { Actions, Modal, NoteField, selectNumericInput } from './ui'
import { money, yuan } from './model'
import { asInput, decimalInput, grossCents, initialPrice, pricePreview } from './pricing'
import { PriceFields, PriceInput } from './PriceFields'
import { bySequence, fields, isComplete, requiredFields, type JobDetail, type ReviewChanges, type ReviewRow } from './recognition'

type Props = {
  job: Pick<JobDetail, 'id' | 'status' | 'result'>; busy: boolean; saveError: string; change: (data: ReviewChanges) => Promise<boolean>
}

export const couponPrefix = /^(?:优惠券(?:[:：]|$)|【优惠券】)/

function EditEntry({ row, close, save, busy, saveError }: {
  row: ReviewRow; close: () => void; save: (next: ReviewRow) => void; busy: boolean; saveError: string
}) {
  const [name, setName] = useState(row.name)
  const [note, setNote] = useState(row.note)
  const [draft, setDraft] = useState(() => initialPrice(row.price, row.quantity, row.item?.discount ?? row.discount, row.amount))
  const [hasPaid, setHasPaid] = useState(!!row.amount)
  const hasPrefix = couponPrefix.test(name.trim())
  const coupon = hasPrefix || couponPrefix.test(row.name.trim())
  const pricing = coupon ? { ...draft, discountText: '' } : draft
  const { price, quantity } = pricing
  const preview = pricePreview(pricing)
  const discount = coupon ? '' : preview.discount
  const amount = hasPaid && preview.amount !== undefined ? asInput(preview.amount) : ''
  const title = coupon && !hasPrefix && name.trim() ? '优惠券：' + name.trim() : name
  const values = { name: title, price, quantity, discount, amount, note }
  const initial = requiredFields.find(key => !row[key].trim()) ?? 'name'
  const missing = requiredFields.filter(key => !values[key].trim())
  const errors = {
    price: !price ? '请补全单价' : coupon && preview.amount === 0 ? '优惠券金额不能为 0' : '',
    quantity: !quantity ? '请补全数量' : coupon && Number(quantity) !== 1 ? '优惠券数量须为 1' : '',
    paid: coupon && preview.discount ? '实付须与券额一致' : '',
  }
  const total = preview.amount !== undefined && coupon ? -Math.abs(preview.amount) : preview.amount
  const warning = coupon && Number(price) > 0 ? '优惠券按负金额抵扣，请确认金额方向' : ''
  const valid = !missing.length && !Object.values(errors).some(Boolean) && total !== undefined
  return <Modal title="核对条目" close={close}>
    <form onFocus={selectNumericInput} onSubmit={event => {
      event.preventDefault()
      if (!busy && valid) save({ ...values, price: decimalInput(price), quantity: decimalInput(quantity), seq: row.seq, certain: row.certain })
    }}>
      <div className="dialog-body">
        <PriceInput label={fields.name} aria-label={fields.name} marked required maxLength={80} data-initial={initial === 'name' ? '' : undefined}
          value={name} onChange={event => setName(event.target.value)} placeholder="填写名称" error={!name.trim() ? '请补全条目名称' : ''} />
        <div className="two-columns price-grid">
          <PriceFields draft={pricing} preview={preview} coupon={coupon} reviewing initial={initial} errors={errors} change={next => {
            if (next.paidText !== null) setHasPaid(!!next.paidText)
            setDraft(next)
          }} />
        </div>
        <NoteField value={note} change={setNote} />
        {valid && warning && <div role="status" className="warning">{warning}</div>}
        {saveError && <div role="alert" className="warning">{saveError}</div>}
      </div>
      <Actions ok="保存" disabled={!valid} busy={busy} close={close}>
        {valid && <strong>{yuan(total)}</strong>}
      </Actions>
    </form>
  </Modal>
}

function EntryDetails({ row, pending = false }: { row: ReviewRow; pending?: boolean }) {
  const calculated = row.item
  const coupon = couponPrefix.test(row.name.trim())
  const cost = coupon ? '' : [row.price && `¥${row.price}`, row.quantity && `× ${row.quantity}`].filter(Boolean).join(' ')
  const info = [cost, row.note, row.issue !== row.note && row.issue].filter(Boolean).join(' · ')
  const discount = calculated?.discount ?? row.discount
  const reduction = calculated && discount ? grossCents(calculated) - calculated.amount : 0
  const validAmount = /^-?\d{1,8}(?:\.\d{1,2})?$/.test(row.amount)
  const amount = calculated ? yuan(calculated.amount) : validAmount ? yuan(Math.round(Number(row.amount) * 100)) : row.amount || '—'
  return <>
    <div className="review-description">
      <div className="review-title"><strong>{row.name.trim() || '待补名称'}</strong>
        {pending && <span className="pending-badge">待确认</span>}
      </div>
      {info && <div className="note">{info}</div>}
    </div>
    <div className="review-price">
      <strong className={'review-amount' + (coupon ? ' red' : '')}>{amount}</strong>
      {discount && <div className="discount">
        {reduction > 0 && discount.endsWith('%') && <span className="muted">{money(reduction)}</span>}
        <span>-{discount}</span>
      </div>}
    </div>
  </>
}

type ReviewEntry = { key: string; row: ReviewRow; group: keyof ReviewChanges }

export function ReceiptReview({ job, busy, saveError, change }: Props) {
  const [editing, setEditing] = useState<string>()
  const showActions = job.status !== 'failed'
  const disabled = busy || job.status !== 'completed'
  const result = job.result
  const entries = (group: keyof ReviewChanges): ReviewEntry[] => result[group].map(row => ({
    key: job.id + ':' + row.seq, row, group,
  }))
  const visible = [...entries('items'), ...entries('uncertain')].sort((left, right) => bySequence(left.row, right.row))
  const target = editing && visible.find(entry => entry.key === editing)

  function move(entry: ReviewEntry, to: keyof ReviewChanges, updated = entry.row) {
    if (to === 'items' && !isComplete(updated)) return false
    const keep = (row: ReviewRow) => row.seq !== entry.row.seq
    const next: ReviewChanges = {
      items: result.items.filter(keep),
      uncertain: result.uncertain.filter(keep),
      skipped: result.skipped.filter(keep),
    }
    next[to].push(updated)
    next[to].sort(bySequence)
    return change(next)
  }
  async function save(row: ReviewRow) {
    if (target && await move(target, target.group, row)) setEditing(undefined)
  }
  function renderRow(entry: ReviewEntry) {
    const { row, key, group } = entry
    const uncertain = group === 'uncertain'
    const confirmable = row.item && isComplete(row)
    return <div key={key} data-seq={row.seq} className={'review-row ' + (uncertain ? 'uncertain-row' : 'recognized-row')}>
      <EntryDetails row={row} pending={uncertain} />
      {showActions && <div className="review-actions flex">
        {confirmable && <button className="icon" title="修改" disabled={disabled} onClick={() => setEditing(key)}><Pencil /></button>}
        {uncertain ? <>
          <button className="btn" disabled={disabled} onClick={() => confirmable ? move(entry, 'items') : setEditing(key)}>
            {confirmable ? '确认' : '补全'}
          </button>
          <button className="plain muted" disabled={disabled} onClick={() => move(entry, 'skipped')}>忽略</button>
        </> : <button className="icon review-confirmed" title="退回待确认" aria-label="已确认，退回待确认" disabled={disabled}
          onClick={() => move(entry, 'uncertain')}><CircleCheck /></button>}
      </div>}
    </div>
  }
  return <section className={'receipt-review panel' + (showActions ? '' : ' read-only')}>
    {!!visible.length && <div className="review-group">
      <h3 className="flex"><ListChecks />识别条目<span>{visible.length}</span></h3>
      {visible.map(renderRow)}
    </div>}
    {!!result.skipped.length && <details className="review-skipped"><summary>已忽略 · {result.skipped.length} 项</summary>
      {entries('skipped').map(entry => <div className="review-row" key={entry.key} data-seq={entry.row.seq}>
        <EntryDetails row={entry.row} />
        <button className="link" disabled={disabled} onClick={() => move(entry, 'uncertain')}><Undo2 />恢复</button>
      </div>)}
    </details>}
    {target && job.status === 'completed' && <EditEntry key={target.key} row={target.row} busy={busy} saveError={saveError} close={() => setEditing(undefined)} save={save} />}
  </section>
}
