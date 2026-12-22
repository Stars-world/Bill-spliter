import { useRef, useState } from 'react'
import { newEntry, type Entry } from './billDraft'
import { Plus, TicketPercent, Trash2, X } from 'lucide-react'
import { defaultGroupName, defaultReceipt, emptyPart, modeLabel, receiptName, yuan, type Item, type Part, type Shares } from './model'
import type { WorkbookPreview } from './recognition'
import { Actions, memberTone, Modal, NoteField, ShortName } from './ui'
import { apportion, decimalInput, initialPrice, pricePreview, repricedParts } from './pricing'
import { PriceFields, PriceInput } from './PriceFields'
import { SelectableChips } from './SelectableChips'

export function MemberButtons({ members, shares, amounts, toggle, disabled, highlight, practiceSweep }: {
  practiceSweep?: (success: boolean) => void
  members: string[]; shares: Shares; amounts?: Shares; toggle: (name: string) => void; disabled?: boolean; highlight?: string
}) {
  return <SelectableChips practiceSweep={practiceSweep}>{members.map(name => {
    const active = Object.hasOwn(shares, name)
    return <button type="button" className="chip" key={name} aria-label={name} disabled={disabled} data-tone={memberTone(name)} aria-pressed={active}
      title={active && amounts && Object.hasOwn(amounts, name) ? `${name} ${yuan(amounts[name])}` : name}
      data-preview={active && highlight === name || undefined} onClick={() => toggle(name)}><ShortName name={name} peers={members} /></button>
  })}</SelectableChips>
}

type ItemFormProps = {
  item?: Item; close: () => void; submit: (item: Item, more: boolean) => Promise<boolean>; remove?: () => void
  members: string[]; busy: boolean; entry?: Entry; changeEntry?: (entry?: Entry) => void; receipts?: string[]; initialReceipt?: string
}

function initialValues(item?: Item) {
  return {
    name: item?.name ?? '', pricing: initialPrice(item?.price, item?.quantity, item?.discount),
    note: item?.note ?? '', selected: [] as string[],
  }
}

export function ItemForm({ item, close, submit, remove, members, busy, entry, changeEntry, receipts = [], initialReceipt }: ItemFormProps) {
  const inline = !item
  const [fields, setFields] = useState<Entry>(() => entry ?? initialValues(item))
  const [chosenReceipt, setChosenReceipt] = useState(item ? receiptName(item) : initialReceipt)
  const destination = entry?.receipt ?? chosenReceipt
  const receipt = destination && receipts.includes(destination) ? destination : receipts.at(-1) ?? defaultReceipt
  const { name, pricing, note, selected } = fields
  const { price, quantity } = pricing
  function change(patch: Partial<Entry>) {
    const next = { ...fields, receipt, ...patch }
    setFields(next)
    const { pricing } = next
    const filled = next.name || pricing.price || pricing.paidText || next.note || pricing.discountText || next.selected.length || pricing.quantity !== '1'
    changeEntry?.(filled ? next : undefined)
  }
  const [extras, setExtras] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const preview = pricePreview(pricing)
  const invalid = preview.amount === undefined || !name.trim()
  const shares = Object.fromEntries(selected.filter(person => members.includes(person)).map(person => [person, 1]))
  const memberButtons = <MemberButtons members={members} shares={shares} toggle={person => {
    change({ selected: selected.includes(person) ? selected.filter(value => value !== person) : [...selected, person] })
  }} />
  const save = async (more = false) => {
    if (invalid || busy) return
    const units = decimalInput(quantity)
    const next = item ? { name: name.trim(), price: decimalInput(price), quantity: units, receipt, discount: preview.discount,
      note: note.trim(), adjustment: item.adjustment && units === '1' && !preview.discount,
      parts: repricedParts(item.parts, units, preview.amount) } : newEntry({ ...fields, receipt }, { members, receipts })
    if (await submit(next, more)) {
      if (more) {
        setFields(initialValues()); setChosenReceipt(receipt); setExtras(false)
        requestAnimationFrame(() => nameRef.current?.focus())
      }
    }
  }
  const nameInput = <PriceInput ref={nameRef} autoFocus={inline} data-initial required label="条目名称" aria-label="条目名称" maxLength={80} value={name}
    error={!inline && !name.trim() ? '请填写条目名称' : ''}
    onChange={event => change({ name: event.target.value })} placeholder={inline ? '条目名称' : '例如：气泡水'}
    onPaste={event => {
      const [pasted, memo] = event.clipboardData.getData('text').trim().split(/\t|\r?\n/)
      if (!pasted || !memo || note || name || pasted.length > 80 || memo.length > 200) return
      event.preventDefault(); change({ name: pasted, note: memo }); setExtras(true)
    }} />
  const prices = <PriceFields draft={pricing} preview={preview} grouped={!!item && item.parts.length > 1}
    errors={!inline && !price ? { price: '请填写单价' } : undefined} change={next => change({ pricing: next })} />
  const receiptSelect = receipts.length > 1 && <label className="receipt-select">所属账单<select aria-label="所属账单" value={receipt} onChange={event => {
    setChosenReceipt(event.target.value)
    change({ receipt: event.target.value })
  }}>
    {receipts.map(name => <option key={name}>{name}</option>)}
  </select></label>
  if (inline) return <form className="inline-item" onSubmit={event => { event.preventDefault(); save() }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || busy) return
      if (event.key === 'Escape') { changeEntry?.(); close() }
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); save(true) }
    }}>
    {receiptSelect}<div className="draft-fields">
      {nameInput}{prices}
    </div>
    {extras && <input autoFocus aria-label="备注" maxLength={200} value={note} placeholder="备注（可选）" onChange={event => change({ note: event.target.value })} />}
    <div className="draft-footer">{memberButtons}
      <div className="draft-actions">
        {!extras && <button className="link add-note" type="button" title={note || undefined} onClick={() => setExtras(true)}>添加备注</button>}
        <button className="btn primary" type="submit" disabled={invalid || busy} aria-busy={busy && !invalid} title="按 Enter 添加并继续录入">添加</button>
        <button className="icon" type="button" title="取消添加" disabled={busy} onClick={() => { changeEntry?.(); close() }}><X /></button>
      </div>
    </div>
  </form>
  return <Modal title="编辑条目" close={close}>
    <form onSubmit={event => { event.preventDefault(); save() }}>
      <div className="dialog-body">
        {nameInput}
        {receiptSelect}
        <div className="two-columns price-grid">{prices}</div>
        <NoteField multiline value={note} change={note => change({ note })} />
      </div>
      <Actions close={close} ok="保存" disabled={invalid} busy={busy}>
        {remove && <button type="button" className="plain red remove-item" aria-label="删除此条目" title="删除此条目" disabled={busy} onClick={remove}><Trash2 /></button>}
      </Actions>
    </form>
  </Modal>
}

export function SplitForm({ item, amount, available, submit, close, busy }: {
  item: Item; amount: number; available: number; submit: (parts: Part[]) => void; close: () => void; busy: boolean
}) {
  const quantity = Number(item.quantity)
  const maxGroups = Math.min(available, quantity)
  const [groups, setGroups] = useState(() => [Math.floor(quantity / 2), Math.ceil(quantity / 2)]
    .map(size => ({ size: String(size), name: '' })))
  const groupList = useRef<HTMLDivElement>(null)
  const units = groups.map(group => Number(group.size))
  const used = units.reduce((sum, value) => sum + value, 0)
  const validSize = (value: string) => /^\d+$/.test(value) && Number(value) > 0
  const validSizes = groups.every(group => validSize(group.size))
  const valid = validSizes && used === quantity && groups.length >= 2 && groups.length <= maxGroups
  const amounts = valid ? apportion(amount, units) : []
  function balance(next: typeof groups, target: number) {
    const fixed = next.filter((_, position) => position !== target)
    if (fixed.every(group => validSize(group.size))) {
      const remaining = quantity - fixed.reduce((sum, group) => sum + Number(group.size), 0)
      next[target] = { ...next[target], size: String(Math.max(1, remaining)) }
    }
    setGroups(next)
  }
  function remove(index: number) {
    const next = groups.filter((_, position) => position !== index)
    balance(next, next.length - 1)
  }
  function add() {
    const next = [...groups, { size: '1', name: '' }]
    let source = groups.length - 1
    while (source > 0 && units[source] === 1) source--
    next[source] = { ...next[source], size: String(units[source] - 1) }
    setGroups(next)
    requestAnimationFrame(() => {
      const list = groupList.current
      if (list) list.scrollTop = list.scrollHeight
    })
  }
  function edit(index: number, value: string) {
    const next = [...groups]
    next[index] = { ...next[index], size: value }
    const last = next.length - 1
    balance(next, index === last ? last - 1 : last)
  }
  return <Modal title="拆分条目" close={close}>
    <form onSubmit={event => {
      event.preventDefault()
      if (valid && !busy) submit(units.map((size, index) => ({
        ...emptyPart(String(size)), name: groups[index].name.trim(), note: item.parts[0].note,
      })))
    }}>
      <div className="dialog-body">
        <strong>{item.name} × {quantity}</strong>
        <div className="split-groups" ref={groupList}>
          {groups.map(({ size, name }, index) => <div key={index} className="flex split-line">
            <input className="split-name" aria-label={defaultGroupName(index) + '名称'} placeholder={defaultGroupName(index)} value={name} maxLength={48}
              onChange={event => setGroups(groups.map((group, position) => position === index ? { ...group, name: event.target.value } : group))} />
            <input className="split-size" aria-label={defaultGroupName(index) + '数量'} inputMode="numeric" required value={size} maxLength={4} aria-invalid={!validSize(size)}
              onChange={event => edit(index, event.target.value)} />件
            <strong>{valid ? yuan(amounts[index]) : '—'}</strong>
            <button type="button" className="icon" disabled={groups.length <= 2} title="移除此组" onClick={() => remove(index)}><X /></button>
          </div>)}
        </div>
        <div className="flex split-total">
          <button type="button" className="link" disabled={groups.length >= maxGroups || !valid} onClick={add}><Plus />添加分组</button>
          <span className={'push ' + (!valid ? 'red' : '')} role="status">{!validSizes ? '每组件数须为正整数' :
            used === quantity ? `合计 ${quantity} 件` : `${used < quantity ? '还差' : '超出'} ${Math.abs(used - quantity)} 件`}</span>
        </div>
        {!!Object.keys(item.parts[0].shares).length && <div className="warning">拆分后清空原有参与人和分配方式，各组重新分配。</div>}
      </div>
      <Actions close={close} ok="确认拆分" disabled={!valid} busy={busy} />
    </form>
  </Modal>
}

export function ExcelPreview({ data, pending, busy, toggle }: {
  data: WorkbookPreview; pending: Set<number>; busy: boolean; toggle: (index: number) => void
}) {
  const issues = new Map(data.review.issues.map(issue => [issue.index, issue.reason]))
  return <div className="scroll"><table>
    <thead><tr><th>条目名称</th><th>单价</th><th>数量</th><th>折扣</th><th>金额</th><th>参与人</th></tr></thead>
    <tbody>{data.items.map((row, index) => <tr key={index} className={pending.has(index) ? 'file-pending' : ''}>
      <td>{row.name}{row.coupon && <div className="coupon-tag"><TicketPercent />优惠券</div>}{row.note && <div className="note">{row.note}</div>}
        {issues.has(index) && <div className="file-issue">
          {pending.has(index) && <span>{issues.get(index)}</span>}
          <button type="button" className="link" aria-pressed={!pending.has(index)} disabled={busy} onClick={() => toggle(index)}>
            {pending.has(index) ? '确认' : '撤回确认'}
          </button>
        </div>}
      </td>
      <td>{row.coupon ? '—' : row.price}</td><td>{row.coupon ? '—' : row.quantity}</td>
      <td className={row.discount ? 'red' : ''}>{row.discount ? `-${row.discount}` : '—'}</td>
      <td className={row.coupon ? 'red' : ''}>{yuan(row.amount)}</td>
      <td>{Object.keys(row.shares).length ? Object.entries(row.shares).map(([name, weight], position) =>
        <span key={name}>{position > 0 && '、'}<ShortName name={name} peers={data.members} />{row.coupon ? ` 减 ${Math.abs(Number(row.locked?.[name]))} 元`
          : Object.values(row.shares).some(value => value !== 1) && ` ${weight} 份`}</span>) : row.coupon ? modeLabel.spend : '待分配'}</td>
    </tr>)}</tbody>
  </table></div>
}
