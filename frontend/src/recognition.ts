import { api, type Imported } from './model'

export const fields = {
  name: '条目名称', price: '单价', quantity: '数量', discount: '折扣', amount: '实付', note: '备注',
}
export type Entry = Record<keyof typeof fields, string>
export type CheckedEntry = Entry & { issue?: string; item?: Imported['items'][number] }
export type ReviewRow = CheckedEntry & { seq: number; certain: boolean }
export type ReadyRow = ReviewRow & { item: Imported['items'][number] }
export type Recognition = { items: ReadyRow[]; uncertain: ReviewRow[]; skipped: ReviewRow[] }
export type ReviewChanges = Record<keyof Recognition, ReviewRow[]>
export type Job = {
  id: string; created: string; imageCount: number; status: 'waiting' | 'streaming' | 'completed' | 'failed'
  version: number; count: number; pending: number; total: number; error: string | null
}
export type JobDetail = Job & { result: Recognition; hasModelImages?: boolean }
export const isActive = (job: Job) => job.status === 'waiting' || job.status === 'streaming'
export const jobPath = (bill: string) => `projects/${bill}/recognitions`
export const blankResult = (): Recognition => ({ items: [], uncertain: [], skipped: [] })
export const bySequence = (left: ReviewRow, right: ReviewRow) => left.seq - right.seq
export const requiredFields: (keyof Entry)[] = ['name', 'price', 'quantity']
export const isComplete = (entry: Entry) => requiredFields.every(key => entry[key].trim())
export type WorkbookPreview = Imported & {
  review: { status: 'checked' | 'incomplete'; issues: { index: number; reason: string }[]; warning?: string }
}

export function recognizeWorkbook(file: File, signal: AbortSignal) {
  return api<WorkbookPreview>('import', 'POST', file, signal)
}

export function startJob(bill: string, files: File[]) {
  const form = new FormData()
  for (const file of files) form.append('images', file)
  return api<Job>(jobPath(bill), 'POST', form)
}

export function saveReview(bill: string, job: Job, result: ReviewChanges) {
  const entry = ({ seq, name, price, quantity, discount, amount, note }: ReviewRow) => ({ seq, name, price, quantity, discount, amount, note })
  return api<Pick<JobDetail, 'version' | 'result'>>(`${jobPath(bill)}/${job.id}?version=${job.version}`, 'PATCH', {
    items: result.items.map(entry), uncertain: result.uncertain.map(entry), skipped: result.skipped.map(entry),
  })
}
