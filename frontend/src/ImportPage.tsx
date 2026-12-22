import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, Copy, FileDown, FileSpreadsheet, History, ImagePlus,
  LoaderCircle, ScanLine, Upload, X } from 'lucide-react'
import { ExcelPreview } from './ItemForms'
import { ReceiptPhoto } from './ReceiptPhoto'
import { ReceiptReview } from './ReceiptReview'
import { go, yuan, type Bill, type Imported } from './model'
import { prepareImages, type SelectedImage } from './prepareImages'
import { bySequence, isActive, isComplete, jobPath, recognizeWorkbook, type Job, type WorkbookPreview } from './recognition'
import { useRecognition } from './useRecognition'
import { returnFromImport } from './useBillNavigation'
import { Modal } from './ui'
import './import.css'

export type ImportBatch = Imported & { receipt: string }
type Destination = { title: string; append: boolean; chosen: string }
type Workbook = { file: File; target: Destination; data: WorkbookPreview; pending: Set<number> }
type Props = { bill: Bill; jobId?: string; initialFiles: File[]; busy: boolean; submit: (data: ImportBatch[]) => Promise<void> }

const templatePrompt = '请把账单整理成 .xlsx 文件。第一张工作表命名为“账单”，首行依次为“条目名称”“单价”“数量”“折扣”“金额”“备注”。每行一项，最多 1000 项，不要合计行或公式。名称必填，最多 80 字，备注可空，最多 200 字。金额用人民币元，最多两位小数，退款记负数。数量为正数，最多三位小数，未填按 1 计。折扣填减免额或带 % 的减免率，无折扣留空。金额填账单上的实付金额，与计算结果不同时也要保留原值。未注明实付金额时留空，由网页计算。只知道实付金额时，留空单价、数量和折扣。仅在我指定分配时，才从 G 列起按成员姓名（最多 12 个字符，汉字占 2 个）添加列，填写正整数份数，不参与者填 0 或留空。未计入商品实付金额的整单优惠券单列一行，名称写“优惠券：券名”，金额填减免金额，单价、数量、折扣留空，不要重复扣减。优惠券行的成员列默认全部留空，按整单消费金额比例分配；若我指定每人优惠，则填各自减免金额（元，不是份数，合计须等于券额），未参与者留空。不要猜测缺失信息。'

function copyWithSelection() {
  const previous = document.activeElement
  const field = document.createElement('textarea')
  field.value = templatePrompt
  field.readOnly = true
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  document.body.append(field)
  try {
    field.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
  }
}

function WorkbookTools() {
  const [dialog, setDialog] = useState<'download' | 'copy'>()
  const [copied, setCopied] = useState(false)
  const close = () => setDialog(undefined)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(templatePrompt)
    } catch {
      if (!copyWithSelection()) {
        setCopied(false)
        return setDialog('copy')
      }
    }
    setCopied(true)
  }
  return <>
    <div className="workbook-tools flex">
      <button className="icon" title="下载账单模板" aria-label="下载账单模板" aria-haspopup="dialog" onClick={() => setDialog('download')}><FileDown /></button>
      <button className="icon" title={copied ? '已复制' : '复制制表提示词'} aria-label="复制制表提示词" onClick={copyPrompt}>
        {copied ? <Check /> : <Copy />}
      </button>
    </div>
    {dialog === 'download' && <Modal title="下载账单模板" close={close}>
      <div className="dialog-body confirm">下载「爱拼拼-账单模板.xlsx」？</div>
      <footer className="actions">
        <button className="btn push" onClick={close}>取消</button>
        <a className="btn primary" href="/bill-template.xlsx" download="爱拼拼-账单模板.xlsx" onClick={close}>确认下载</a>
      </footer>
    </Modal>}
    {dialog === 'copy' && <Modal title="复制制表提示词" close={close}>
      <div className="dialog-body">
        <label>请手动复制提示词<textarea readOnly autoFocus onFocus={event => event.target.select()} rows={9} value={templatePrompt} /></label>
      </div>
    </Modal>}
  </>
}

function destination(name: string, receipts: string[]): Destination {
  const base = name.replace(/\.[^.]+$/, '').trim().slice(0, 40) || '账单'
  let title = base
  for (let count = 2; receipts.includes(title); count++) title = `${base} (${count})`
  return { title, append: false, chosen: receipts.at(-1) || '' }
}

const targetName = (target: Destination) => target.append ? target.chosen : target.title.trim()

function TargetPicker({ target, receipts, invalid, busy, change }: {
  target: Destination; receipts: string[]; invalid: boolean; busy: boolean; change: (target: Destination) => void
}) {
  return <div className="import-target">
    {!!receipts.length && <div className="segments">
      <button disabled={busy} aria-pressed={!target.append} aria-label="新建账单" onClick={() => change({ ...target, append: false })}>
        <span className="wide-label">新建账单</span><span className="short-label">新建</span>
      </button>
      <button disabled={busy} aria-pressed={target.append} aria-label="添加到已有账单" onClick={() => change({ ...target, append: true })}>
        <span className="wide-label">添加到已有账单</span><span className="short-label">追加</span>
      </button>
    </div>}
    {target.append ? <label className="receipt-select"><span>选择账单</span><select aria-label="选择账单" value={target.chosen} disabled={busy}
      onChange={event => change({ ...target, chosen: event.target.value })}>
      {receipts.map(name => <option key={name}>{name}</option>)}
    </select></label> : <label className="receipt-select"><span>账单名称</span><input aria-label="账单名称" placeholder="账单名称" maxLength={48} aria-invalid={invalid} value={target.title} disabled={busy}
      onChange={event => change({ ...target, title: event.target.value })} /></label>}
    {invalid && <span className="red" role="alert">{target.title.trim() ? '名称已存在，请改名或选择已有账单' : '请填写账单名称'}</span>}
  </div>
}

function showPending() {
  const fileRow = document.querySelector<HTMLElement>('.excel-preview .file-issue button[aria-pressed=false]')
  if (fileRow) {
    fileRow.scrollIntoView({ block: 'center', inline: 'nearest' })
    fileRow.focus({ preventScroll: true })
    return
  }
  const row = document.querySelector<HTMLElement>('.receipt-review .uncertain-row')
  row?.scrollIntoView({ block: 'center', inline: 'nearest' })
  row?.querySelector<HTMLButtonElement>('.btn')?.focus({ preventScroll: true })
}

const statuses = { waiting: '正在等待识别', streaming: '正在识别', completed: '已识别', failed: '识别失败' }

function Photo({ file, remove, disabled }: { file: File; remove?: () => void; disabled: boolean }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const source = URL.createObjectURL(file)
    setUrl(source)
    return () => URL.revokeObjectURL(source)
  }, [file])
  return <div className="photo-tile">
    {url && <ReceiptPhoto thumbnail={url} label={'预览待上传图片 ' + file.name} />}
    {remove && <button className="photo-remove" aria-label={`移除图片 ${file.name}`} title="移除图片" disabled={disabled} onClick={remove}><X /></button>}
  </div>
}

function Thumbnails({ bill, job }: { bill: string; job: Job }) {
  const count = Math.min(job.imageCount, 3)
  return <span className="job-thumbnails" role="img" aria-label={job.imageCount + ' 张账单图片'}>
    {Array.from({ length: count }, (_, index) => <span className="job-thumbnail" key={index}>
      <img src={`/api/${jobPath(bill)}/${job.id}/thumbnails/${index}`} loading="lazy" alt="" />
      {index === count - 1 && job.imageCount > count && <span>+{job.imageCount - count}</span>}
    </span>)}
  </span>
}

function HistoryList({ bill, history, disabled, open }: {
  bill: string; history: Job[]; disabled: boolean; open: (id: string) => void
}) {
  if (!history.length) return null
  const running = history.some(isActive)
  return <section className="panel recognition-history">
    <h2 className="flex"><History />识别历史<span className="count-pill">{history.length}</span></h2>
    <div className="job-list">{history.map(job => {
      return <button key={job.id} className="job-entry" disabled={disabled || (running && !isActive(job))} onClick={() => open(job.id)}>
        <Thumbnails bill={bill} job={job} />
        <time dateTime={job.created}>{job.created.slice(0, 16).replace('T', ' ')}</time>
        <span className="job-stats">{(job.status === 'completed' || !!job.count) && `${job.count} 项 · ${yuan(job.total)}`}
          {!!job.pending && <span>{job.pending} 项待确认</span>}</span>
        <span className="job-status" data-status={job.status}>{statuses[job.status]}</span>
        <ChevronRight />
      </button>
    })}</div>
  </section>
}

export function ImportPage({ bill, jobId, initialFiles, busy, submit }: Props) {
  const [images, setImages] = useState<SelectedImage[]>([])
  const [target, setTarget] = useState<Destination>()
  const [workbook, setWorkbook] = useState<Workbook>()
  const [imageTab, setImageTab] = useState(true)
  const imageMode = !!jobId || imageTab
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const jobs = useRecognition(bill.id, jobId)
  const job = jobId && jobs.selected?.id === jobId ? jobs.selected : undefined
  const fromList = useRef(false)
  const resume = useRef(!jobId)
  const imageBase = '/api/' + jobPath(bill.id) + '/' + job?.id
  const result = job?.result
  const receipts = bill.project.receipts
  const disabled = busy || reading || jobs.running || jobs.loading || jobs.saving || jobs.starting
  const imageTarget = target ?? destination(job ? `账单 ${job.created.slice(5, 16).replace('T', ' ')}` : '账单', receipts)
  const duplicates = (target: Destination) => !target.append && (!target.title.trim() || receipts.includes(target.title.trim()))
  const workbookData = workbook?.data
  const added = workbookData?.members.filter(name => !bill.project.members.includes(name)) || []
  const batches: ImportBatch[] = imageMode ? [{
    receipt: targetName(imageTarget), members: [], items: result ? [...result.items].sort(bySequence).map(row => row.item) : [],
  }] : workbook ? [{
    receipt: targetName(workbook.target), members: workbook.data.members,
    items: workbook.data.items.filter((_, index) => !workbook.pending.has(index)),
  }] : []
  const pending = imageMode ? result?.uncertain.length || 0 : workbook?.pending.size || 0
  const invalid = imageMode ? job?.status !== 'completed' || !!pending || !!jobs.reviewError || !job.result.items.every(isComplete) || duplicates(imageTarget)
    : !workbook || duplicates(workbook.target)
  const entries = batches.flatMap(batch => batch.items)
  const total = entries.reduce((sum, item) => sum + item.amount, 0)
  const hasContent = imageMode ? !!images.length : !!workbookData
  const importPath = bill.id + '/import'
  function openJob(id: string) {
    fromList.current = true
    setTarget(undefined); setError(''); setImageTab(true)
    go(importPath + '/' + id)
  }
  function back() {
    if (jobId && fromList.current) history.back()
    else returnFromImport(bill.id, !!jobId)
  }
  async function startRecognition() {
    if (jobId || controller.current || disabled) return
    setError('')
    const id = await jobs.start(images.map(image => image.file))
    if (id && location.hash === '#/' + importPath) {
      setImages([])
      openJob(id)
    }
  }
  useEffect(() => {
    if (jobs.loading || !resume.current) return
    resume.current = false
    if (jobs.active) return openJob(jobs.active.id)
    if (initialFiles.length) load(initialFiles, !/\.xlsx$/i.test(initialFiles[0].name))
  }, [jobs.loading])
  useEffect(() => () => controller.current?.abort(), [])
  async function load(files: File[], asImages: boolean) {
    if (jobId || !files.length || controller.current || disabled) return
    setImageTab(asImages); setError('')
    const workbookFile = files[0]
    if (!asImages) {
      setWorkbook(undefined)
      if (files.length !== 1 || !/\.xlsx$/i.test(workbookFile.name)) return setError('请选择一个 .xlsx 账单文件')
      if (workbookFile.size > 5 * 1024 * 1024) return setError('Excel 文件不能超过 5 MiB')
    }
    const request = new AbortController()
    controller.current = request
    setReading(true)
    try {
      if (asImages) {
        const selected = await prepareImages(images, files, request.signal)
        if (!request.signal.aborted) { setImages(selected); setTarget(undefined) }
        return
      }
      const data = await recognizeWorkbook(workbookFile, request.signal)
      if (request.signal.aborted) return
      const pending = new Set(data.review.issues.map(issue => issue.index))
      setWorkbook({ file: workbookFile, target: destination(workbookFile.name, receipts), data, pending })
    } catch (error) {
      if (!request.signal.aborted) setError((error as Error).message)
    } finally {
      controller.current = null
      if (!request.signal.aborted) setReading(false)
    }
  }
  const picker = <label className={hasContent ? 'file-name' : 'drop'}>
    {reading ? <LoaderCircle className="spinner" /> : imageMode ? <ImagePlus /> : <Upload />}
    {reading ? (imageMode ? '正在处理图片…' : '正在核对账单…') : imageMode ? (hasContent ? '继续添加图片' : '选择或拖入账单图片')
      : workbookData ? '更换文件' : '选择或拖入 Excel 账单 (.xlsx)'}
    <input key={String(imageMode)} name={imageMode ? 'images' : 'workbook'} type="file" multiple={imageMode} disabled={disabled}
      accept={imageMode ? 'image/jpeg,image/png,image/webp' : '.xlsx'}
      onChange={event => { load(Array.from(event.target.files || []), imageMode); event.target.value = '' }} />
  </label>
  return <main className="wrap import-page" aria-busy={reading || jobs.saving} onDrop={event => {
    event.preventDefault(); setDragging(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length) load(files, !/\.xlsx$/i.test(files[0].name))
  }} onDragOver={event => {
    if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(!jobId && !disabled) }
  }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }}>
    <div className="page-heading">
      <button className="plain" onClick={back} disabled={busy || jobs.saving}><ArrowLeft />{jobId ? '返回' : '返回账单'}</button>
    </div>
    <section className={'panel import-source' + (dragging ? ' drag-active' : '')}>
      <header className="flex">
        <div className="import-title flex">
          <h1>{jobId ? '识别详情' : '导入账单'}</h1>
          {job && <span className="job-meta">{job.imageCount} 张图片 · <time dateTime={job.created}>
            <span>{job.created.slice(0, 5)}</span>{job.created.slice(5, 16).replace('T', ' ')}
          </time></span>}
        </div>
        {!jobId && <div className="segments" role="group" aria-label="导入方式">
          <button disabled={disabled} aria-pressed={imageMode} onClick={() => { setImageTab(true); setError('') }}><ScanLine />账单识别</button>
          <button disabled={disabled} aria-pressed={!imageMode} onClick={() => { setImageTab(false); setError('') }}><FileSpreadsheet />上传文件</button>
        </div>}
      </header>
      {jobId && !job && jobs.loading && <div role="status" className="flex muted"><LoaderCircle className="spinner" />正在加载识别记录</div>}
      {!jobId && <div className={hasContent ? 'more-files flex' : 'first-upload'}>
          {hasContent && (imageMode ? <span>已选 {images.length} / 8 张</span> : <strong>{workbook?.file.name}</strong>)}
          {picker}
          {!hasContent && (imageMode ? <div className="upload-notice">最多 8 张 · JPG / PNG / WebP · 点击开始识别后统一发送</div>
            : <WorkbookTools />)}
        </div>}
      {imageMode && (job || (!jobId && !!images.length)) && <div className="photo-strip flex">
        {job ? <div className="job-thumbnails full">
          {Array.from({ length: job.imageCount }, (_, index) => <ReceiptPhoto key={job.id + index} legacy={job.hasModelImages === false}
            label={'预览第 ' + (index + 1) + ' 张账单图片'} thumbnail={imageBase + '/thumbnails/' + index} preview={imageBase + '/previews/' + index} />)}
        </div> : images.map(({ file }, index) => <Photo key={index} file={file} disabled={disabled}
          remove={() => { setImages(images.filter((_, position) => position !== index)); setError('') }} />)}
        {jobs.running && job && <span className="job-progress flex push" role="status"><LoaderCircle className="spinner" />
          {jobs.reconnecting ? '正在重新连接' : statuses[job.status]}</span>}
        {!job && <button className="btn primary push" disabled={disabled} onClick={startRecognition}>
          {jobs.starting ? <><LoaderCircle className="spinner" />正在上传</> : <><ScanLine />开始识别</>}
        </button>}
      </div>}
      {!jobId && imageMode && images.some(image => image.serverResize) && <div role="status" className="muted">
        部分图片未在浏览器中压缩，开始识别后将发送原图，由服务器处理。
      </div>}
      {imageMode && job?.error && <div role="alert" className="warning">{job.error}</div>}
      {(error || (imageMode && jobs.error)) && <div role="alert" className="warning flex">{error || jobs.error}
        {!error && <button className="link push" onClick={jobs.reload}>刷新</button>}
      </div>}
    </section>
    {imageMode ? <>
      {job && result && (result.items.length || pending || result.skipped.length ? <ReceiptReview key={job.id} job={job}
        busy={disabled} saveError={jobs.reviewError} change={jobs.change} />
        : job.status === 'completed' && <div className="panel job-empty">没有识别到可用的账单</div>)}
      {!jobId && <HistoryList bill={bill.id} history={jobs.history} disabled={busy || reading || jobs.loading || jobs.starting} open={openJob} />}
    </> : workbook && workbookData && <section className="panel excel-preview">
      {workbookData.review.warning && <div role="status" className="warning">{workbookData.review.warning}</div>}
      {!!added.length && <div className="warning">将加入账单：{added.join('、')}</div>}
      <ExcelPreview data={workbookData} pending={workbook.pending} busy={busy} toggle={index => {
        const pending = new Set(workbook.pending)
        if (pending.has(index)) pending.delete(index)
        else pending.add(index)
        setWorkbook({ ...workbook, pending })
      }} />
    </section>}
    {(imageMode ? job && job.status !== 'failed' && (entries.length + pending > 0 || !!result?.skipped.length) : hasContent) && <footer className="import-footer panel">
      {imageMode && job && jobs.reviewError && <div className="review-error warning flex" role="alert">
        {jobs.reviewError}<button className="link push" disabled={disabled} onClick={jobs.reload}>重新打开</button>
      </div>}
      <div className="import-summary" aria-live="polite">
        <strong>{entries.length} 项 · {yuan(total)}</strong>
        {!!pending && <button className="review-jump" disabled={disabled} onClick={showPending} title="定位待核对的条目">
          {pending} 项待确认{!imageMode && '，将忽略'}
        </button>}
      </div>
      {imageMode ? job?.status === 'completed' && <TargetPicker target={imageTarget} receipts={receipts} invalid={duplicates(imageTarget)} busy={disabled} change={setTarget} />
        : workbook && <TargetPicker target={workbook.target} receipts={receipts} invalid={invalid} busy={busy} change={target => setWorkbook({ ...workbook, target })} />}
      <button className="btn primary" disabled={disabled || invalid || !entries.length}
        aria-busy={jobs.saving && !invalid && !!entries.length} onClick={() => submit(batches)}>
        {(busy || jobs.running) && <LoaderCircle className="spinner" />}{imageMode ? (jobs.running ? '正在识别' : '导入') : `${workbook?.target.append ? '追加' : '导入'} ${entries.length} 项`}
      </button>
    </footer>}
  </main>
}
