import { emptyPart, getValue, type Item, type Part, type PartResult } from './model'

const decimal = /^-?\d{1,12}(?:\.\d{1,2})?$/
const validQuantity = /^\d{1,12}(?:\.\d{1,3})?$/
const hundredths = (text: string) => Math.round(Number(text) * 100)
export const asInput = (cents: number) => (cents / 100).toFixed(2)
export const decimalInput = (text: string) => text.replace(/^(-?\d+)\.$/, '$1')

function rounded(value: bigint, divisor: bigint): number {
  if (value < 0n) return -rounded(-value, divisor)
  return Number((value + divisor / 2n) / divisor)
}

function subtotal(price: string, quantity: string) {
  return BigInt(hundredths(price)) * BigInt(Math.round(Number(quantity) * 1000))
}

export function grossCents(item: Pick<Item, 'price' | 'quantity'>) {
  return rounded(subtotal(item.price, item.quantity), 1000n)
}

export type DiscountUnit = '%' | '¥'
export type PriceDraft = {
  price: string; quantity: string; unit: DiscountUnit; discountText: string; paidText: string | null; previousRate?: string
}

const ratePattern = /^\d{1,3}(?:\.\d{1,6})?$/

function afterPercent(base: bigint, percent: string) {
  const millionths = BigInt(Math.round(Number(percent) * 1_000_000))
  return rounded(base * (100_000_000n - millionths), 100_000_000_000n)
}

function rateForPayment(base: bigint, paid: number) {
  if (rounded(base, 1000n) === paid) return '0'
  if (!paid) return '100'
  const deduction = base - BigInt(paid) * 1000n
  for (let digits = 2; digits <= 6; digits++) {
    const scale = 10 ** digits
    const rate = String(rounded(deduction * BigInt(100 * scale), base) / scale)
    if (afterPercent(base, rate) === paid) return rate
  }
  return ''
}

export function pricePreview({ price, quantity, unit, discountText, paidText }: PriceDraft) {
  const invalid = (field: 'quantity' | 'price' | 'discount' | 'paid', error: string) =>
    ({ field, error, value: discountText, discount: '', amount: undefined })
  if (!quantity) return invalid('quantity', '请填写数量')
  if (!validQuantity.test(decimalInput(quantity))) return invalid('quantity', '正数，最多三位小数')
  if (Number(quantity) <= 0 || Number(quantity) > 9999) return invalid('quantity', '范围 0.001～9999')
  if (!price) return invalid('price', paidText || discountText ? '请先填写单价' : '')
  if (!decimal.test(decimalInput(price))) return invalid('price', '单价请输入数字，最多两位小数')
  if (Math.abs(hundredths(price)) > 9_999_999_999) return invalid('price', '单价不能超过 99,999,999.99 元')
  const base = subtotal(price, quantity)
  const gross = rounded(base, 1000n)
  if (Math.abs(gross) > 9_999_999_999) return invalid('price', '原价不能超过 99,999,999.99 元')
  let value = discountText
  if (value && unit === '%' && (!ratePattern.test(decimalInput(value)) || Number(value) > 100))
    return invalid('discount', '0%～100%，最多六位小数')
  if (value && unit === '¥' && (!decimal.test(decimalInput(value)) || Number(value) < 0))
    return invalid('discount', '折扣金额不能为负，最多两位小数')
  if (base < 0 && Number(value)) return invalid('discount', '负金额不支持折扣')
  if (unit === '¥' && gross >= 0 && hundredths(value) > gross) return invalid('discount', '折扣金额不能超过原价')
  if (paidText !== null) {
    if (paidText && !decimal.test(decimalInput(paidText))) return invalid('paid', '实付请输入数字，最多两位小数')
    const paid = paidText ? hundredths(paidText) : gross
    if (base < 0 && paid !== gross) return invalid('paid', '退款请直接修改单价或数量')
    if (base >= 0 && (paid < 0 || paid > gross)) return invalid('paid', '实付须在 0 和原价之间')
    value = paid === gross ? '' : unit === '¥' ? asInput(gross - paid) : rateForPayment(base, paid)
    if (paid !== gross && !value) return invalid('paid', '请切换为金额折扣')
  }
  const amount = unit === '%' ? afterPercent(base, value) : gross - hundredths(value)
  const discount = !Number(value) ? '' : unit === '%' ? String(Number(value)) + '%' : asInput(hundredths(value))
  return { field: undefined, error: '', value, amount, discount }
}

export function initialPrice(price = '', quantity = '1', discount = '', paid = ''): PriceDraft {
  const percent = discount.endsWith('%')
  const draft: PriceDraft = { price, quantity, unit: !discount || percent ? '%' : '¥',
    discountText: percent ? discount.slice(0, -1) : discount, paidText: null }
  if (paid && (!decimal.test(paid) || pricePreview(draft).amount !== hundredths(paid))) draft.paidText = paid
  return draft
}

export function finishPayment(draft: PriceDraft): PriceDraft {
  if (draft.paidText === null) return draft
  const preview = pricePreview(draft)
  if (preview.amount === undefined) return draft
  return { ...draft, discountText: preview.value, paidText: null, previousRate: undefined }
}

export function switchUnit(draft: PriceDraft, unit: DiscountUnit): PriceDraft {
  if (unit === draft.unit) return draft
  const preview = pricePreview(draft)
  if (preview.amount === undefined || !preview.value) return { ...draft, unit, previousRate: undefined }
  const value = unit === '¥' ? asInput(grossCents(draft) - preview.amount)
    : draft.previousRate ?? rateForPayment(subtotal(draft.price, draft.quantity), preview.amount)
  if (!value) return draft
  return { ...draft, unit, discountText: value, paidText: null, previousRate: unit === '¥' ? preview.value : undefined }
}

export function changeBase(draft: PriceDraft, field: 'price' | 'quantity', value: string): PriceDraft {
  return { ...draft, [field]: value.trim(), previousRate: undefined }
}

export function apportion(cents: number, weights: number[]) {
  if (!cents) return weights.map(() => 0)
  const total = BigInt(weights.reduce((sum, weight) => sum + weight, 0))
  const numerators = weights.map(weight => BigInt(Math.abs(cents)) * BigInt(weight))
  const amounts = numerators.map(value => Number(value / total))
  const ranking = numerators.map((value, index) => ({ index, remainder: Number(value % total) }))
    .sort((left, right) => right.remainder - left.remainder)
  const extra = Math.abs(cents) - amounts.reduce((sum, amount) => sum + amount, 0)
  for (const { index } of ranking.slice(0, extra)) amounts[index]++
  return cents < 0 ? amounts.map(amount => -amount) : amounts
}

function amountMismatch(part: Part, amount: number) {
  const fixed = Object.values(part.locked).map(hundredths)
  if (!fixed.length) return false
  if (fixed.some(value => amount < 0 ? value > 0 : value < 0)) return true
  const total = fixed.reduce((sum, value) => sum + value, 0)
  if (Math.abs(total) > Math.abs(amount)) return true
  const automatic = Object.keys(part.shares).some(person => !Object.hasOwn(part.locked, person))
  return !automatic && total !== amount
}

export function repricedParts(parts: Part[], quantity: string, amount: number): Part[] {
  const amounts = parts.length === 1 ? [amount] : apportion(amount, parts.map(part => Math.round(Number(part.quantity) * 1000)))
  return parts.map((part, index) => ({
    ...part,
    quantity: parts.length === 1 ? quantity : part.quantity,
    review: part.review || amountMismatch(part, amounts[index]),
  }))
}

export function reviewMessage(part: Part, amount: number) {
  if (amountMismatch(part, amount)) return '原分配与条目金额不符，请重新确认分配。'
  if (part.mode === 'manual' && Object.keys(part.locked).length === Object.keys(part.shares).length) return '请核对分摊金额并确认分配。'
  return '参与人已变更，请重新确认分配。'
}

export function combineParts(item: Item, results: PartResult[]): Part {
  const parts = item.parts.filter(part => Object.keys(part.shares).length)
  const merged = emptyPart(item.quantity)
  merged.note = [...new Set(item.parts.map(part => part.note).filter(Boolean))].join(' · ')
  if (!parts.length) return merged
  const members = [...new Set(parts.flatMap(part => Object.keys(part.shares)))]
  merged.mode = parts.every(part => part.mode === parts[0].mode && !Object.keys(part.locked).length) ? parts[0].mode : 'manual'
  merged.review = parts.length !== item.parts.length || parts.some(part => part.review)
  merged.shares = Object.fromEntries(members.map(name => [name, merged.mode === 'ratio'
    ? parts.reduce((sum, part) => sum + (getValue(part.shares, name) || 0), 0) : 1]))
  if (merged.mode === 'manual') {
    merged.locked = Object.fromEntries(members.map(name => [name, asInput(results.reduce((sum, row) =>
      sum + (getValue(row.allocations, name) || 0), 0))]))
  }
  return merged
}
