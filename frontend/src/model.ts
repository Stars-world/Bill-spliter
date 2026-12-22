import type { ExportReport } from './exportPng'

export type Shares = Record<string, number>
export type Mode = 'equal' | 'ratio' | 'manual' | 'spend'
export type Part = {
  quantity: string; note: string; shares: Shares; mode: Mode; locked: Record<string, string>
  name?: string; order?: string[]; review?: boolean
}
export type Item = {
  uid?: string
  name: string; price: string; quantity: string; discount: string; receipt?: string
  adjustment: boolean; coupon?: boolean; note: string; parts: Part[]
}
export type Project = { title: string; members: string[]; receipts: string[]; items: Item[]; settled: boolean }
export type RecordInfo = { id: string; version: number; updated: string }
export type Summary = RecordInfo & Omit<Project, 'items' | 'receipts'> & { demo: boolean; count: number; total: number }
export type HomeData = { projects: Summary[]; members: string[]; version: number }
export type PartResult = { amount: number; allocations: Shares; basis?: Shares }
export type Bill = RecordInfo & {
  project: Project
  result: { total: number; pending: number; totals: Shares; rows: { amount: number; parts: PartResult[] }[] }
}
export type Imported = {
  members: string[]
  items: (Omit<Item, 'adjustment' | 'parts'> & { shares: Shares; amount: number; locked?: Part['locked'] })[]
}
export type SaveRoster = (members: string[]) => Promise<boolean>
export type Notify = (text: string) => void

export const money = (cents: number) => (cents / 100).toLocaleString('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
})
export const yuan = (cents: number) => (cents < 0 ? '−¥' : '¥') + money(Math.abs(cents))
export const day = (updated: string) => updated.slice(0, 10)
export const sum = (weights: Shares) => Object.values(weights).reduce((total, value) => total + value, 0)
export const emptyPart = (quantity: string): Part => ({ quantity, shares: {}, note: '', mode: 'equal', locked: {} })
export const isPending = (item: Item) => item.parts.some(part => part.mode !== 'spend' && (part.review || !Object.keys(part.shares).length))
export const defaultReceipt = '账单 1'
export const receiptName = (item: Item) => item.receipt || defaultReceipt
export const modeLabel = { equal: '均分', ratio: '比例', manual: '自定义', spend: '按金额' }
export const couponModes = ['spend', 'manual'] as const
export const percentage = (amount: number, total: number) => `${Number((amount * 100 / total).toFixed(2))}%`
export const getValue = <Value,>(record: Record<string, Value>, key: string) => Object.hasOwn(record, key) ? record[key] : undefined
export const defaultGroupName = (index: number) => `第 ${index + 1} 组`
export const groupName = (part: Part, index: number) => part.name || defaultGroupName(index)
export function partName(item: Item, index: number) {
  if (item.coupon && item.name !== '优惠券') return `优惠券 · ${item.name}`
  const part = item.parts[index]
  return item.parts.length > 1 ? `${item.name} · ${groupName(part, index)} × ${part.quantity}` : item.name
}

function allocationFraction(part: Part, row: PartResult, name: string) {
  if (part.mode === 'spend' && row.basis) return percentage(row.basis[name], sum(row.basis))
  if (row.basis) return percentage(row.allocations[name], row.amount)
  if (Object.hasOwn(part.locked, name)) return '指定金额'
  const automatic = Object.keys(part.shares).filter(person => !Object.hasOwn(part.locked, person))
  const ratio = part.mode === 'ratio'
  const denominator = automatic.reduce((total, person) => total + (ratio ? part.shares[person] : 1), 0)
  const share = ratio ? part.shares[name] : 1
  return (Object.keys(part.locked).length ? '余款 ' : '') + `${share}/${denominator}`
}

export function reportFor({ project, updated, result }: Bill): ExportReport {
  const grouped = project.receipts.length > 1
  return {
    title: project.title, date: day(updated), timestamp: updated.slice(0, 16).replace('T', ' '), total: result.total,
    itemCount: project.items.reduce((total, item) => total + item.parts.length, 0),
    members: project.members.map((name, memberIndex) => {
      const lines: ExportReport['members'][number]['lines'] = []
      project.items.forEach((item, index) => {
        item.parts.forEach((part, partIndex) => {
          const row = result.rows[index].parts[partIndex]
          if (!Object.hasOwn(row.allocations, name)) return
          lines.push({ partId: `${index}-${partIndex}`, name: partName(item, partIndex),
            note: [grouped && receiptName(item), item.note, part.note].filter(Boolean).join(' · '),
            adjustment: item.adjustment, coupon: item.coupon, amount: row.amount, fraction: allocationFraction(part, row, name),
            allocated: row.allocations[name] })
        })
      })
      return { name, index: memberIndex, total: result.totals[name], lines }
    }),
  }
}

export function visibleReport(report: ExportReport, hidden: ReadonlySet<string>): ExportReport {
  if (!hidden.size) return report
  const members = report.members.filter(member => !hidden.has(member.name))
  const parts = new Set<string>()
  for (const member of members) {
    for (const line of member.lines) parts.add(line.partId)
  }
  const total = members.reduce((amount, member) => amount + member.total, 0)
  return { ...report, members, total, itemCount: parts.size, partial: true }
}

export async function api<Output>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<Output> {
  const file = body instanceof File
  const form = body instanceof FormData
  const headers = new Headers({ 'X-Split-Bill': '1' })
  if (!form) headers.set('Content-Type', file ? 'application/octet-stream' : 'application/json')
  const response = await fetch('/api/' + path, {
    method, signal, headers,
    body: file || form ? body : JSON.stringify(body),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw Object.assign(new Error(result?.detail || '连接失败，请重试'), { status: response.status })
  return result
}

export function go(path = '') {
  window.location.hash = '#/' + path
}
