import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { GripVertical, Minus, Plus, RotateCcw, Undo2 } from 'lucide-react'
import { couponLabel, couponModes, getValue, modeLabel, percentage, sum, yuan, type Mode, type Part, type PartResult } from './model'
import { Actions, Avatar, memberTone, Modal, ShortName } from './ui'
import { allocationDraft, initialDraft, invalidInput, transfer, type Destination, type Draft, type Source } from './allocationDraft'
import { reviewMessage } from './pricing'
import './allocation.css'

type Props = {
  name: string; part: Part; result: PartResult; members: string[]; busy: boolean
  close: () => void; submit: (part: Part) => void; manualStep?: boolean
}
const itemModes = ['equal', 'ratio', 'manual'] as const
const instructions = {
  equal: '拖动气泡交换金额',
  ratio: '拖动气泡交换或合并份数',
  manual: '点击气泡填写，拖动交换或叠加金额',
  spend: '',
}
type Motion = { source: Source; left: number; top: number; touch: boolean; target?: Destination }

function destination(mode: Mode, source: Source, left: number, top: number): Destination | undefined {
  const element = document.elementFromPoint(left, top)
  const person = element?.closest<HTMLElement>('[data-person]')?.dataset.person
  if (!person || person === source.person) return
  const bubble = element?.closest<HTMLElement>('[data-bubble]')?.dataset.bubble
  if (bubble && bubble !== source.kind && source.kind !== 'balance') return
  return { person, merge: mode !== 'equal' && (!!bubble || source.kind === 'balance') }
}

export function Allocation({ name, part, result, members: people, close, submit, busy, manualStep }: Props) {
  const { basis } = result
  const coupon = basis !== undefined
  const basisTotal = basis ? sum(basis) : 0
  const amount = coupon ? -result.amount : result.amount
  const spenders = basis ? people.filter(person => Object.hasOwn(basis, person)) : []
  const selected = part.mode === 'spend' ? (spenders.length ? spenders : people) : people.filter(person => Object.hasOwn(part.shares, person))
  const [draft, setDraft] = useState(() => initialDraft(part, selected, result.allocations, coupon))
  const [editing, setEditing] = useState<string>()
  const history = useRef<Draft[]>([])
  const lastField = useRef('')
  const [motion, setMotion] = useState<Motion>()
  const [picked, setPicked] = useState<Source>()
  const [warning, setWarning] = useState('')
  const { mode, weights, note } = draft
  const members = mode === 'spend' ? spenders : selected
  const { missing, edited, amounts, balance, invalidAmount, overLimit, error } =
    allocationDraft(draft, members, part.quantity, amount, basis)
  const manual = mode === 'manual'
  const incomplete = manual && (missing.length > 0 || balance !== 0)
  const canSubmit = !incomplete && !error
  const activeSource = motion?.source ?? picked
  function change(patch: Partial<Draft>, field = '') {
    if (!field || field !== lastField.current) {
      history.current.push(draft)
      if (history.current.length > 80) history.current.shift()
    }
    lastField.current = field
    setDraft({ ...draft, ...patch }); setPicked(undefined); setWarning('')
  }
  function undo() {
    const previous = history.current.pop()
    if (!previous) return
    lastField.current = ''
    setDraft(previous); setPicked(undefined); setEditing(undefined); setWarning('')
  }
  function reset() {
    setEditing(undefined)
    if (manual) change({ manual: {} })
    else change({ weights: Object.fromEntries(members.map(person => [person, 1])), order: [] })
  }
  function setAmount(person: string, value: string) {
    change({ manual: { ...draft.manual, [person]: value.trim() } }, `amount-${person}`)
  }
  function setWeight(person: string, step: number) {
    change({ weights: { ...weights, [person]: weights[person] + step } })
  }
  function apply(source: Source, target: Destination) {
    setPicked(undefined)
    if (source.person === target.person || invalidAmount) return
    const next = transfer(draft, source, target, members, amounts, balance)
    if (typeof next === 'string') setWarning(next)
    else change(next)
  }
  const start = useRef<{ left: number; top: number; source: Source; moved: boolean } | undefined>(undefined)
  const touchUndo = useRef(false)
  function move(event: PointerEvent<HTMLButtonElement>) {
    const origin = start.current
    if (!origin || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const { clientX: left, clientY: top } = event
    if (!origin.moved && Math.hypot(left - origin.left, top - origin.top) < 5) return
    origin.moved = true
    setPicked(undefined)
    setMotion({ source: origin.source, left, top, touch: event.pointerType === 'touch', target: destination(mode, origin.source, left, top) })
  }
  function dragLabel({ source, target }: Motion) {
    const action = source.kind === 'balance' || target?.merge ? '合并' : '交换'
    if (source.kind === 'ratio') return action + ' ' + weights[source.person] + '份'
    const cents = source.kind === 'balance' ? balance : amounts[source.person]
    return action + ' ' + (Number.isFinite(cents) ? cents / 100 + '¥' : '—')
  }
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!motion || !list.current) return
    const element = list.current
    const bounds = element.getBoundingClientRect()
    const step = motion.top < bounds.top + 26 ? -10 : motion.top > bounds.bottom - 26 ? 10 : 0
    if (!step) return
    const timer = window.setInterval(() => { element.scrollTop += step }, 24)
    return () => window.clearInterval(timer)
  }, [motion])
  function bubble(source: Source, disabled = false) {
    const { kind, person, label } = source
    const type = kind === 'amount' ? '金额' : kind === 'ratio' ? '份数' : '剩余金额'
    const selected = activeSource?.kind === kind && activeSource.person === person
    const editable = manual && kind === 'amount'
    const invalid = editable && (overLimit.includes(person) || invalidInput(getValue(draft.manual, person) || ''))
    const hint = kind === 'balance' ? '拖到成员上，加上剩余金额' : mode === 'equal' ? '拖到其他成员交换金额' :
      editable ? '点击修改，拖到头像交换，拖到金额气泡合并' : '拖到头像交换，拖到份数气泡合并'
    const merging = motion?.target?.person === person && motion.target.merge && motion.source.kind === kind
    return <button type="button" className={`value-bubble ${kind}-bubble${merging ? ' merging' : ''}`}
      data-bubble={kind} aria-label={`${person}${type}气泡`} aria-pressed={editable ? undefined : selected} disabled={disabled} title={hint}
      aria-invalid={invalid || undefined} aria-describedby={invalid ? 'allocation-hint' : undefined}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        start.current = { left: event.clientX, top: event.clientY, source, moved: false }
      }} onPointerMove={move} onPointerCancel={() => { start.current = undefined; setMotion(undefined) }}
      onPointerUp={event => {
        if (!start.current?.moved) return
        const target = destination(mode, source, event.clientX, event.clientY)
        setMotion(undefined)
        if (target) apply(source, target)
      }} onClick={event => {
        if (event.detail && start.current?.moved) { start.current = undefined; return }
        if (picked && person && (picked.kind === kind || picked.kind === 'balance')) apply(picked, { person, merge: mode !== 'equal' })
        else if (editable) setEditing(person)
        else setPicked(selected ? undefined : source)
      }}><GripVertical />{label}</button>
  }
  const message = warning || error
  const instruction = mode === 'equal' && picked ? '点击另一位成员交换金额' : instructions[mode]
  return <Modal title={coupon ? '分配优惠券' : '分配金额'} close={close} wide hideHeader>
    <form className="allocation-form" onSubmit={event => { event.preventDefault(); if (canSubmit && !busy) submit(edited) }}
      onBlur={() => { lastField.current = '' }} onKeyDown={event => {
        if (event.key === 'Escape' && (picked || motion)) { event.preventDefault(); setPicked(undefined); setMotion(undefined); start.current = undefined }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !(event.target instanceof HTMLInputElement)) {
          event.preventDefault(); undo()
        }
      }}>
      <div className="dialog-body" ref={list}>
        <div className="flex line-title"><strong>{name}</strong><strong className={'push' + (coupon ? ' red' : '')}>{yuan(result.amount)}</strong></div>
        <div className="mode-picker flex">
          {manualStep ? <strong>自定义金额</strong> : <div className="segments">{(coupon ? couponModes : itemModes).map(value =>
            <button type="button" key={value} aria-pressed={mode === value} onClick={() => {
              if (value !== mode) change({ mode: value })
            }}>{coupon && (value === 'manual' || value === 'spend') ? couponLabel[value] : modeLabel[value]}</button>)}</div>}
          <button type="button" className="icon push" aria-label="撤销分配操作" title="撤销分配操作" disabled={!history.current.length}
            onPointerDown={event => { touchUndo.current = event.pointerType === 'touch' }}
            onPointerUp={event => {
              if (!touchUndo.current || !event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) return
              undo()
            }}
            onClick={event => { if (!touchUndo.current || !event.detail) undo() }}><Undo2 /></button>
        </div>
        {part.review && mode !== 'spend' && <div className="warning">{reviewMessage(part, result.amount)}</div>}
        {mode === 'spend' && !spenders.length ? <div className="warning">本账目所有商品分配完成且有正消费金额后，优惠券将自动分配。</div> :
        <div className={`allocation-board ${mode}`}>
          <div className="allocation-row table-label">
            <span>参与人</span>
            {mode === 'ratio' && <span>份数</span>}
            {mode === 'spend' && <span>券前金额</span>}
            <span>{coupon ? '优惠金额' : '分摊金额'}</span>
          </div>
          {members.map(person => {
            const cents = getValue(amounts, person)
            const target = motion?.target?.person === person
            const weight = weights[person]
            const input = getValue(draft.manual, person) || ''
            const label = manual && !input ? '点击填写' : cents === undefined ? '—' : manual && invalidInput(input) ? input : yuan(cents)
            return <div key={person} data-person={person} data-tone={memberTone(person)} className={`allocation-row${target ? ' drop-target' : ''}`}>
              <button type="button" className="person-name flex" title={person} aria-label={`${person}头像`} aria-disabled={!picked}
                onClick={() => { if (picked) apply(picked, { person, merge: false }) }}>
                <Avatar name={person} /><ShortName name={person} peers={members} />
              </button>
              {mode === 'ratio' && <div className="stepper flex">
                <button className="icon" type="button" aria-label={`${person}减少一份`} disabled={weight <= 0} onClick={() => setWeight(person, -1)}><Minus /></button>
                {bubble({ person, kind: 'ratio', label: `${weight} 份` })}
                <button className="icon" type="button" aria-label={`${person}增加一份`} disabled={weight >= 99999} onClick={() => setWeight(person, 1)}><Plus /></button>
              </div>}
              {mode === 'spend' && basis && <span className="coupon-basis">{yuan(basis[person])}<span>{percentage(basis[person], basisTotal)}</span></span>}
              {mode === 'ratio' || mode === 'spend' ? <strong className="share-amount" aria-label={`${person}分摊金额`}>{label}</strong> :
                manual && editing === person ? <input autoFocus className="bubble-edit" aria-label={`${person}分摊金额`} inputMode={amount < 0 ? 'text' : 'decimal'}
                  value={input} placeholder="0.00" aria-invalid={overLimit.includes(person) || invalidInput(input)} aria-describedby="allocation-hint"
                  onChange={event => setAmount(person, event.target.value)}
                  onBlur={() => setEditing(undefined)} onKeyDown={event => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur() }
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      if (lastField.current === `amount-${person}`) undo()
                      else setEditing(undefined)
                    }
                  }} /> : bubble({ kind: 'amount', person, label }, !manual && cents === undefined)}
            </div>
          })}
        </div>}
        {manual && <div className="balance-line flex" aria-live="polite">剩余金额
          {bubble({ kind: 'balance', person: '', label: invalidAmount ? '—' : yuan(balance) }, invalidAmount || !balance)}
        </div>}
      </div>
      {(instruction || message) && <p id="allocation-hint" className="allocation-hint" role={message ? 'alert' : undefined}>
        {message || instruction}
      </p>}
      <Actions close={close} ok="确认分配" disabled={!canSubmit} busy={busy}>
        {(mode === 'ratio' || manual) && <button className="plain reset" type="button" aria-label="重置" onClick={reset} disabled={busy}
          title={manual ? '清空所有填写的金额' : '恢复每人 1 份'}><RotateCcw /><span>重置</span></button>}
        <input aria-label="备注（可选）" maxLength={200} placeholder="备注（可选）" value={note} onChange={event => change({ note: event.target.value }, 'note')} />
      </Actions>
      {motion && <div className="drag-ghost" data-touch={motion.touch || undefined}
        style={{ '--drag-x': motion.left + 'px', '--drag-y': motion.top + 'px' } as CSSProperties}>{dragLabel(motion)}</div>}
    </form>
  </Modal>
}
