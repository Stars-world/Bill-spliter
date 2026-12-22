import { calculate } from './calculate'
import { defaultReceipt, emptyPart, receiptName, type Bill, type Item, type Project, type RecordInfo } from './model'
import { decimalInput, pricePreview, type PriceDraft } from './pricing'

export type Entry = { name: string; pricing: PriceDraft; note: string; selected: string[]; receipt?: string }
export type Editing = { saved: Bill; bill: Bill; entry?: Entry }
export type Save = (project: Project, draft?: { entry: Entry | undefined }) => Promise<Bill | undefined>
type Cached = RecordInfo & { project: Project; entry?: Entry }

const draftKey = (id: string) => 'aipinpin:' + id + ':draft'

export function newEntry(fields: Entry, { members, receipts }: Pick<Project, 'members' | 'receipts'>): Item {
  const { name, pricing, note, selected, receipt } = fields
  const preview = pricePreview(pricing)
  if (!name.trim() || preview.amount === undefined) throw new Error('请先补全正在添加的条目，或取消添加。')
  const quantity = decimalInput(pricing.quantity)
  const shares = Object.fromEntries(selected.filter(person => members.includes(person)).map(person => [person, 1]))
  return {
    name: name.trim(), price: decimalInput(pricing.price), quantity, discount: preview.discount, note: note.trim(),
    receipt: receipt && receipts.includes(receipt) ? receipt : receipts.at(-1) || defaultReceipt,
    adjustment: false, parts: [{ ...emptyPart(quantity), shares }],
  }
}

export function withItems(project: Project, items: Item[]): Project {
  const receipts = [...new Set([...project.receipts, ...items.map(receiptName)])]
  if (receipts.length > 2000) throw new Error('每个账本最多 2000 张账单')
  const identified = items.map(item => item.uid ? item : { ...item, uid: crypto.getRandomValues(new Uint32Array(4)).join('-') })
  return { ...project, receipts, items: identified, settled: false }
}

export function insertItems(items: Item[], entries: Item[], remove?: number) {
  const remaining = items.filter((_, index) => index !== remove)
  const receipt = receiptName(entries[0])
  let offset = remaining.length
  while (offset && receiptName(remaining[offset - 1]) !== receipt) offset--
  if (!offset) offset = remaining.length
  remaining.splice(offset, 0, ...entries)
  return { items: remaining, offset }
}

function itemValues(item: Item, members: string[]) {
  const rate = item.discount.endsWith('%')
  const discount = Number(rate ? item.discount.slice(0, -1) : item.discount)
  return JSON.stringify([
    item.name, receiptName(item), item.note, item.adjustment, !!item.coupon, Number(item.price), Number(item.quantity),
    discount, rate && discount !== 0,
    item.parts.map(part => [Number(part.quantity), part.name ?? '', part.note, part.mode, !!part.review, part.order ?? [],
      members.map(name => [part.shares[name], Object.hasOwn(part.locked, name) ? Number(part.locked[name]) : null])]),
  ])
}

export function sameProject(left: Project, right: Project) {
  return left.title === right.title && left.items.length === right.items.length &&
    JSON.stringify(left.members) === JSON.stringify(right.members) &&
    JSON.stringify(left.receipts) === JSON.stringify(right.receipts) &&
    left.items.every((item, index) => item === right.items[index] ||
      (item.uid === right.items[index].uid && itemValues(item, left.members) === itemValues(right.items[index], right.members)))
}

export function changeProject(state: Editing, project: Project): Editing {
  const next = withItems(project, project.items)
  const { saved } = state
  const bill = sameProject(next, saved.project) ? saved : { ...saved, project: next, result: calculate(next) }
  return { ...state, bill }
}

export function modified(state: Editing) {
  return !!state.entry || state.bill.project !== state.saved.project
}

function readDraft(id: string): Cached | undefined {
  const text = localStorage.getItem(draftKey(id))
  if (!text) return
  try { return JSON.parse(text) } catch { localStorage.removeItem(draftKey(id)) }
}

export function clearDraft(id: string, version?: number) {
  try {
    if (version !== undefined && readDraft(id)?.version !== version) return
    localStorage.removeItem(draftKey(id))
  } catch { return }
}

export function cacheDraft(state: Editing) {
  const { id, version, updated } = state.saved
  if (!modified(state)) return clearDraft(id, version)
  const existing = readDraft(id)
  if (existing && existing.version > version) throw new Error('其他窗口已更新此账单，请重新打开最新版本')
  const record: Cached = { id, version, updated, project: state.bill.project, entry: state.entry }
  localStorage.setItem(draftKey(id), JSON.stringify(record))
}

export function openDraft(saved: Bill): Editing {
  const state = { saved, bill: saved }
  try {
    const cached = readDraft(saved.id)
    if (!cached) return state
    if (cached.id !== saved.id || cached.version !== saved.version || cached.updated !== saved.updated) {
      if (cached.version <= saved.version) clearDraft(saved.id, cached.version)
      return state
    }
    const { entry } = cached
    if (entry) {
      const { name, note, pricing, selected } = entry
      if (!Array.isArray(selected) || !pricing || !['%', '¥'].includes(pricing.unit) ||
        [name, note, pricing.quantity, pricing.price, pricing.discountText, pricing.paidText ?? '', ...selected]
          .some(value => typeof value !== 'string')) throw new Error()
    }
    cached.project.items.forEach((item, index) => {
      if (item.uid) return
      const source = saved.project.items[index]
      item.uid = source?.uid
      if (source?.name !== item.name || source.parts.length !== item.parts.length) return
      item.parts.forEach((part, position) => {
        const previous = source.parts[position]
        if (previous.name && previous.name === part.note && !previous.note) {
          part.name = previous.name
          part.note = ''
        }
      })
    })
    return { ...changeProject(state, cached.project), entry }
  } catch {
    clearDraft(saved.id, saved.version)
    return state
  }
}
