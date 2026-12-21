import { automaticAmounts } from './allocationDraft'
import { receiptName, sum, type Bill, type Item, type Part, type PartResult, type Project, type Shares } from './model'
import { apportion, asInput, initialPrice, pricePreview } from './pricing'

const limit = 9_999_999_999
const decimal = /^-?\d{1,12}(?:\.\d{1,2})?$/

function quantity(value: string) {
  const text = value.trim()
  if (!/^\d{1,12}(?:\.\d{1,3})?$/.test(text) || Number(text) <= 0 || Number(text) > 9999)
    throw new Error('数量须大于 0 且不超过 9999，最多三位小数')
  return Math.round(Number(text) * 1000)
}

function cents(value: string) {
  const text = value.trim()
  if (!decimal.test(text)) throw new Error('金额应为数字，最多两位小数')
  const amount = Math.round(Number(text) * 100)
  if (Math.abs(amount) > limit) throw new Error('金额绝对值不能超过 99,999,999.99 元')
  return amount || 0
}

function lineAmount(item: Item, units: number) {
  const price = item.price.trim()
  const unit = cents(price)
  const discount = item.discount.trim()
  const draft = initialPrice(price, item.quantity.trim(), discount)
  if (discount) {
    const value = draft.discountText.trim()
    if (draft.unit === '%') {
      if (!/^-?\d{1,12}(?:\.\d{1,6})?$/.test(value) || Number(value) < 0 || Number(value) > 100)
        throw new Error('减免比例应为 0%～100%，最多六位小数')
      draft.discountText = String(Number(value))
    } else if (!decimal.test(value) || Number(value) < 0) throw new Error('减免金额不能为负，最多两位小数')
  }
  const preview = pricePreview(draft)
  if (preview.amount !== undefined) return preview.amount || 0
  const base = BigInt(unit) * BigInt(units)
  if (base >= BigInt(limit) * 1000n + 500n && discount) {
    const reduction = Number(draft.discountText)
    const amount = draft.unit === '%'
      ? Number((base * BigInt(100_000_000 - Math.round(reduction * 1_000_000)) + 50_000_000_000n) / 100_000_000_000n)
      : Number((base + 500n) / 1000n) - Math.round(reduction * 100)
    if (amount < 0) throw new Error('减免金额不能超过原价')
    if (amount <= limit) return amount
  }
  throw new Error(preview.error || '请检查单价、数量和折扣')
}

function allocate(part: Part, amount: number, members: string[], coupon: boolean): Shares {
  const { mode, shares, locked, order = [] } = part
  const participants = Object.keys(shares)
  const weights = Object.values(shares)
  if (mode === 'spend') {
    if (!coupon) throw new Error('仅优惠券支持按消费分配')
    if (participants.length || Object.keys(locked).length || order.length || part.review)
      throw new Error('按消费分配的优惠券不能预设成员、金额、顺序或待确认状态')
    return {}
  }
  if (participants.some(name => !members.includes(name)) || Object.keys(locked).some(name => !Object.hasOwn(shares, name)))
    throw new Error('请检查参与分配的成员')
  if (order.length > 32 || weights.some(weight => !Number.isInteger(weight) || weight < 0 || weight > 99999))
    throw new Error('请检查参与人顺序和份数，份数须为 0～99999 的整数')
  if (mode !== 'ratio' && weights.includes(0)) throw new Error('仅比例分配允许填写 0 份')
  if (coupon) {
    if (mode !== 'manual') throw new Error('优惠券仅支持按消费或自定义分配')
    if (weights.some(weight => weight !== 1)) throw new Error('自定义优惠券的参与人份数须为 1')
    if (part.review && Object.values(locked).some(value => cents(value) > 0)) throw new Error('优惠券的指定金额不能为正数')
  }
  if (!participants.length || part.review) return {}
  const fixed = Object.fromEntries(Object.entries(locked).map(([name, value]) => [name, cents(value)]))
  for (const [name, value] of Object.entries(fixed)) {
    if (!shares[name] && value) throw new Error('0 份成员的指定金额必须为 0')
    if (amount >= 0 ? value < 0 : value > 0) throw new Error('指定金额的正负号应与条目金额一致')
  }
  const assigned = sum(fixed)
  if (Math.abs(assigned) > Math.abs(amount)) throw new Error('指定金额合计不能超过条目金额')
  const remaining = amount - assigned
  const automatic = members.filter(name => Object.hasOwn(shares, name) && !Object.hasOwn(fixed, name))
  if (!automatic.length) {
    if (!sum(shares)) throw new Error('总份数必须大于 0')
    if (remaining) throw new Error('指定金额合计与条目金额相差 ' + asInput(Math.abs(remaining)) + ' 元')
    return fixed
  }
  if (mode === 'manual') throw new Error('请填写所有参与人的金额')
  if (!automatic.some(name => shares[name])) throw new Error('参与自动分配的总份数必须大于 0')
  return { ...fixed, ...automaticAmounts({ mode, order, weights: shares }, automatic, remaining) }
}

export function calculate(project: Project): Bill['result'] {
  const { items, members } = project
  if (members.length > 32 || items.length > 2000) throw new Error('每张账单最多 32 人、2000 个条目')
  if (new Set(members).size !== members.length) throw new Error('成员姓名不能重复')
  if (items.reduce((count, item) => count + item.parts.length, 0) > 10000) throw new Error('拆分后每张账单最多 10000 笔')
  const spending = new Map<string, Map<string, number>>()
  const incomplete = new Set<string>()
  let total = 0
  let volume = 0
  const rows = items.map(item => {
    const receipt = receiptName(item)
    const units = quantity(item.quantity)
    const amount = lineAmount(item, units)
    total += amount
    volume += Math.abs(amount)
    if (volume > limit) throw new Error('账单内所有条目的绝对金额之和不能超过 99,999,999.99 元')
    if (!item.parts.length || item.parts.length > 9999) throw new Error('每个条目须有 1～9999 个分组')
    if (item.coupon) {
      if (item.quantity !== '1' || item.parts.length !== 1 || item.parts[0].quantity !== '1') throw new Error('优惠券数量须为 1，不能拆分')
      if (item.discount || item.adjustment) throw new Error('优惠券不支持折扣或矫正款项')
      if (amount >= 0) throw new Error('优惠券的金额须为负数')
    }
    if (item.adjustment && (units !== 1000 || item.discount)) throw new Error('矫正款项仅支持填写金额')
    const sizes = item.parts.map(part => quantity(part.quantity))
    if (sizes.reduce((count, size) => count + size, 0) !== units) throw new Error(item.name + '：拆分数量与总数不符')
    const amounts = apportion(amount, sizes)
    const net = spending.get(receipt) ?? new Map<string, number>()
    spending.set(receipt, net)
    const parts = item.parts.map((part, index): PartResult => {
      const portion = amounts[index] || 0
      let allocations: Shares
      try {
        allocations = allocate(part, portion, members, !!item.coupon)
      } catch (error) {
        throw new Error(item.name + '：' + (error as Error).message)
      }
      if (!item.coupon) {
        if (!Object.keys(allocations).length) incomplete.add(receipt)
        for (const [name, value] of Object.entries(allocations)) net.set(name, (net.get(name) || 0) + value)
      }
      return { amount: portion, allocations }
    })
    return { amount, parts }
  })
  const totals: Shares = Object.fromEntries(members.map(name => [name, 0]))
  let pending = 0
  rows.forEach((row, index) => {
    const item = items[index]
    if (item.coupon) {
      const receipt = receiptName(item)
      const net = spending.get(receipt)!
      const participants = incomplete.has(receipt) ? [] : members.filter(name => (net.get(name) || 0) > 0)
      const basis = Object.fromEntries(participants.map(name => [name, net.get(name)!]))
      const coupon = row.parts[0]
      coupon.basis = basis
      if (item.parts[0].mode === 'spend' && participants.length)
        coupon.allocations = automaticAmounts({ mode: 'spend', order: [], weights: {} }, participants, row.amount, basis)
    }
    for (const part of row.parts) {
      if (!Object.keys(part.allocations).length) pending++
      for (const [name, value] of Object.entries(part.allocations)) totals[name] += value
    }
  })
  if (project.settled && (pending || !rows.length)) throw new Error('请完成所有条目的分配后再结算')
  return { total, pending, totals, rows }
}
