import { getValue, sum, type Mode, type Part, type Shares } from './model'
import { apportion, asInput, decimalInput } from './pricing'

export type Draft = {
  mode: Mode; weights: Shares; manual: Record<string, string>; order: string[]; note: string
}
export type Source = { kind: 'amount' | 'ratio' | 'balance'; person: string; label: string }
export type Destination = { person: string; merge: boolean }
export const invalidInput = (value: string) => !!value && !/^-?\d{1,8}(?:\.\d{1,2})?$/.test(decimalInput(value))

export function initialDraft(part: Part, members: string[], allocations: Shares, coupon: boolean): Draft {
  const legacy = part.mode !== 'manual' && Object.keys(part.locked).length > 0
  const manual = Object.fromEntries(members.map(person => {
    const cents = getValue(allocations, person)
    const saved = getValue(part.locked, person) || ''
    if (coupon) return [person, cents === undefined ? saved.replace(/^-/, '') : asInput(-cents)]
    return [person, legacy && cents !== undefined ? asInput(cents) : saved]
  }))
  return {
    mode: legacy ? 'manual' : part.mode, manual, order: part.order || [], note: part.note,
    weights: Object.fromEntries(members.map(person => [person, part.mode === 'ratio' ? part.shares[person] : 1])),
  }
}

function priorityOrder(order: string[], members: string[]) {
  return Array.from(new Set([...order, ...members])).filter(person => members.includes(person))
}

export function automaticAmounts(draft: Pick<Draft, 'mode' | 'weights' | 'order'>, members: string[], amount: number, basis?: Shares): Shares {
  if (!members.length) return {}
  const priority = draft.mode === 'spend' ? members : priorityOrder(draft.order, members)
  if (draft.mode === 'equal') {
    const unit = Math.trunc(amount / priority.length)
    const extra = amount % priority.length
    return Object.fromEntries(priority.map((name, index) => [name, unit + (index === 0 ? extra : 0) || 0]))
  }
  const weights = draft.mode === 'spend' ? basis : draft.weights
  if (!weights || !sum(weights)) return {}
  const portions = apportion(amount, priority.map(person => weights[person]))
  return Object.fromEntries(priority.map((name, index) => [name, portions[index] || 0]))
}

export function allocationDraft(draft: Draft, members: string[], quantity: string, amount: number, basis?: Shares) {
  const { mode, weights, manual, order, note } = draft
  const shares = mode === 'spend' ? {} : mode === 'ratio' ? weights : Object.fromEntries(members.map(person => [person, 1]))
  const inputs = mode === 'manual' ? Object.fromEntries(Object.entries(manual).map(([name, value]) => [name, decimalInput(value)])) : {}
  const missing = mode === 'manual' ? members.filter(person => !getValue(inputs, person)) : []
  const amounts: Shares = mode === 'manual'
    ? Object.fromEntries(members.map(person => [person, Math.round(Number(getValue(inputs, person) || 0) * 100)]))
    : automaticAmounts(draft, members, amount, basis)
  const invalidAmount = Object.values(inputs).some(invalidInput)
  const balance = amount - sum(amounts)
  const overLimit = mode === 'manual' ? members.filter(person => Math.abs(amounts[person]) > Math.abs(amount)) : []
  const error = !members.length && mode !== 'spend' ? '请先在账单中选择参与人' : invalidAmount ? '请输入有效金额，最多两位小数' :
    members.some(person => amount >= 0 ? amounts[person] < 0 : amounts[person] > 0) ? basis ? '优惠金额不能为负' : '分摊金额的正负号应与条目金额一致' :
    overLimit.length ? '个人金额不能超过可分配总额' :
    mode === 'manual' && (amount >= 0 ? balance < 0 : balance > 0) ? '合计超出可分配总额，请调整金额' :
    mode === 'ratio' && !sum(weights) ? '请至少给一位成员分配 1 份' : ''
  const locked = basis && mode === 'manual' ? Object.fromEntries(members.map(person => [person, asInput(-amounts[person])])) : inputs
  const edited: Part = { quantity, shares, mode, note, locked, order: mode === 'spend' ? [] : order.filter(person => members.includes(person)) }
  return { missing, amounts, balance, invalidAmount, overLimit, error, edited }
}

export function transfer(draft: Draft, source: Source, target: Destination, members: string[], values: Shares, balance: number): Draft | string {
  const from = source.person
  const to = target.person
  if (source.kind === 'balance') {
    const updated = values[to] + balance
    if (updated <= 0) return '调整后金额必须大于 0'
    return { ...draft, manual: { ...draft.manual, [to]: asInput(updated) } }
  }
  if (draft.mode === 'manual') {
    const manual = { ...draft.manual }
    manual[to] = asInput(values[from] + (target.merge ? values[to] : 0))
    manual[from] = asInput(target.merge ? 0 : values[to])
    return { ...draft, manual }
  }
  const priority = priorityOrder(draft.order, members)
  const order = priority.map(name => name === from ? to : name === to ? from : name)
  if (draft.mode === 'equal') return { ...draft, order }
  const weights = { ...draft.weights }
  if (target.merge) {
    if (weights[from] + weights[to] > 99999) return '合并后份数不能超过 99999'
    weights[to] += weights[from]
    weights[from] = 0
    return { ...draft, weights }
  }
  weights[to] = draft.weights[from]
  weights[from] = draft.weights[to]
  return { ...draft, weights, order }
}
