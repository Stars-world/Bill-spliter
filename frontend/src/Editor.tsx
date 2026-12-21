import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, ChevronDown, ChevronRight, FilePlus2, FileUp, ListFilter, Merge, Plus,
  LoaderCircle, ReceiptText, ShoppingBasket, TicketPercent, Trash2, Undo2, UserRoundPlus, X } from 'lucide-react'
import { Allocation } from './Allocation'
import { CouponForm } from './CouponForm'
import { ItemForm, MemberButtons, SplitForm } from './ItemForms'
import { ImportPage, type ImportBatch } from './ImportPage'
import { ItemTitle, usePreview } from './Preview'
import { Actions, Confirm, Faces, memberTone, Modal, ProjectModal, selectNumericInput, ShortName } from './ui'
import { memberTheme } from './exportPng'
import { emptyPart, go, isPending, modeLabel, money, partName, percentage, receiptName, sum, yuan,
  type Bill, type Item, type Notify, type Project, type Save, type SaveRoster, type Shares } from './model'
import { combineParts, grossCents, reviewMessage } from './pricing'

type Dialog = 'setup' | 'add-receipt' | 'remove-receipt' | 'edit' | 'allocate' | 'split' | 'cart' | 'coupon'
type Props = {
  bill: Bill; importing: boolean; jobId?: string; recognizing: boolean; roster: string[]; busy: boolean; save: Save; notify: Notify; saveRoster: SaveRoster
}
const pageSize = 40

function receiptRows({ receipts, items }: Project, pendingRows?: number[]) {
  const grouped = new Map<string, number[]>(receipts.map(name => [name, []]))
  const filter = pendingRows && new Set(pendingRows)
  items.forEach((item, index) => {
    if (filter && !filter.has(index)) return
    const name = receiptName(item)
    if (!grouped.has(name)) grouped.set(name, [])
    grouped.get(name)!.push(index)
  })
  const rows: { receipt: string; index?: number }[] = []
  for (const [receipt, indices] of grouped) {
    if (!filter && !indices.length) rows.push({ receipt })
    for (const index of indices) rows.push({ receipt, index })
  }
  return rows
}

function NewReceipt({ receipts, close, busy, submit }: {
  receipts: string[]; close: () => void; busy: boolean; submit: (name: string) => void
}) {
  const [name, setName] = useState(() => {
    let number = receipts.length + 1
    while (receipts.includes('账目 ' + number)) number++
    return '账目 ' + number
  })
  const duplicate = receipts.includes(name.trim())
  const invalid = !name.trim() || duplicate
  return <Modal title="添加新账单" close={close}>
    <form onSubmit={event => {
      event.preventDefault()
      if (!invalid && !busy) submit(name.trim())
    }}>
      <div className="dialog-body">
        <label>账目名称<input data-initial required maxLength={48} value={name} aria-invalid={duplicate}
          onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} /></label>
        {duplicate && <div role="alert" className="warning">账目名称已存在，请换个名称</div>}
      </div>
      <Actions close={close} ok="添加" disabled={invalid} busy={busy} />
    </form>
  </Modal>
}

function allocationText(allocations: Shares) {
  const counts = new Map<number, number>()
  for (const amount of Object.values(allocations)) counts.set(amount, (counts.get(amount) || 0) + 1)
  return [...counts].sort((left, right) => right[1] - left[1]).map(([amount, count]) => {
    const text = yuan(amount).replace(/\.00$/, '')
    return count > 1 ? `${text} × ${count}` : text
  }).join([...counts.keys()].some(amount => amount < 0) ? ' · ' : ' + ')
}

function locate(index: number, highlight = false, position?: number) {
  requestAnimationFrame(() => {
    const row = document.getElementById(position === undefined ? `item-${index}` : `item-${index}-${position}`)
    row?.scrollIntoView({ block: highlight ? 'center' : 'nearest' })
    if (highlight && row) {
      row.focus({ preventScroll: true })
      row.classList.remove('located')
      requestAnimationFrame(() => row.classList.add('located'))
    }
  })
}

export function Editor({ bill, importing, jobId, recognizing, roster, busy, save, saveRoster, notify }: Props) {
  const [selection, setSelection] = useState<Project>()
  const [undo, setUndo] = useState<{ previous: Project; label: string; version: number; page: number }>()
  const submitting = useRef(false)
  const project = selection ?? bill.project
  const { result } = bill
  const { items, members, receipts } = project
  const priceWidth = Math.min(87, Math.max(49, ...items.map(item => item.coupon ? 0 : 11 + item.price.length * 8)))
  const pending = (index: number) => result.rows[index].parts.some(part => !Object.keys(part.allocations).length)
  const incompleteReceipts = new Set<string>()
  const subtotals = new Map<string, number>()
  items.forEach((item, index) => {
    const receipt = receiptName(item)
    if (!item.coupon && pending(index)) incompleteReceipts.add(receipt)
    subtotals.set(receipt, (subtotals.get(receipt) || 0) + result.rows[index].amount)
  })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [adding, setAdding] = useState(false)
  const [target, setTarget] = useState(0)
  const [partIndex, setPartIndex] = useState(0)
  const [pendingRows, setPendingRows] = useState<number[]>()
  const headingRef = useRef<HTMLDivElement>(null)
  const filterLabel = pendingRows ? '显示全部' : `待分配 ${result.pending}`
  useLayoutEffect(() => {
    const heading = headingRef.current
    if (!heading) return
    const group = heading.querySelector<HTMLElement>('.project-heading')!
    const title = heading.querySelector('h1')!
    const faces = Array.from(group.querySelectorAll<HTMLElement>('.faces .avatar'))
    faces.slice(0, 2).forEach(face => { face.hidden = false })
    const fit = () => {
      delete heading.dataset.compact
      if (faces.length > 2) {
        const available = group.clientWidth - title.scrollWidth - parseFloat(getComputedStyle(group).columnGap)
        const first = faces[0].getBoundingClientRect()
        const step = faces[1].getBoundingClientRect().left - first.left
        const visible = Math.max(2, 1 + Math.floor((available - first.width) / step))
        faces.forEach((face, index) => {
          const hidden = index >= visible
          if (face.hidden !== hidden) face.hidden = hidden
        })
      }
      if (title.scrollWidth > title.clientWidth) heading.dataset.compact = 'tools'
      if (title.scrollWidth > title.clientWidth) heading.dataset.compact = 'title'
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(heading)
    return () => observer.disconnect()
  }, [importing, project.title, members, filterLabel, recognizing])
  const [page, setPage] = useState(0)
  const [files, setFiles] = useState<File[]>([])
  const importFocus = useRef<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const preview = usePreview(bill)
  const current = items[target]
  const rows = receiptRows(project, pendingRows)
  const partCount = items.reduce((total, item) => total + item.parts.length, 0)
  const last = Math.max(0, Math.ceil(rows.length / pageSize) - 1)
  const now = Math.min(page, last)
  const close = () => setDialog(null)
  const saving = busy || !!selection
  const draftKey = `aipinpin:${bill.id}:entry`
  useEffect(() => {
    if (importing) return
    setFiles([])
    if (importFocus.current !== null) {
      locate(importFocus.current, true)
      importFocus.current = null
    }
  }, [importing])
  useEffect(() => {
    if (!saving) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saving])
  useEffect(() => {
    if (!selection || busy || submitting.current) return
    submitting.current = true
    save(selection).then(success => {
      submitting.current = false
      setSelection(latest => success && latest !== selection ? latest : undefined)
    })
  }, [selection, busy, save])
  function open(kind: Dialog, index = 0, position = 0) {
    preview.hide()
    setTarget(index); setPartIndex(position); setDialog(kind)
  }
  function jumpTo(index: number, highlight = false) {
    const visible = rows.some(row => row.index === index)
    if (!visible) setPendingRows(undefined)
    const list = visible ? rows : receiptRows(project)
    setPage(Math.floor(list.findIndex(row => row.index === index) / pageSize))
    const parts = items[index].parts
    locate(index, highlight, parts.length > 1 ? parts.findIndex(part => part.review || !Object.keys(part.shares).length) : undefined)
  }
  useEffect(() => {
    if (!undo) return
    const timer = window.setTimeout(() => setUndo(undefined), 8000)
    return () => window.clearTimeout(timer)
  }, [undo])
  async function restore() {
    if (!undo || saving || undo.version !== bill.version) return
    if (await save(undo.previous)) {
      setPendingRows(undefined); setPage(undo.page); setUndo(undefined)
    }
  }
  async function commit(changed: Item[], options: { members?: string[]; receipts?: string[]; focus?: number; undo?: string } = {}) {
    const next = { ...project, items: changed, members: options.members ?? members, receipts: options.receipts ?? receipts }
    if (!await save(next)) return false
    if (options.undo) setUndo({ previous: bill.project, label: options.undo, version: bill.version + 1, page: now })
    close()
    if (changed.length !== items.length || options.receipts || options.focus !== undefined) setPendingRows(undefined)
    if (options.focus !== undefined) {
      const position = receiptRows(next).findIndex(row => row.index === options.focus)
      setPage(Math.floor(position / pageSize))
      if (importing) importFocus.current = options.focus
      else locate(options.focus)
    }
    return true
  }
  async function addReceipt(name: string) {
    if (!await commit(items, { receipts: [...receipts, name] })) return
    setPage(Math.floor(receiptRows(project).length / pageSize))
    requestAnimationFrame(() => document.getElementById('receipt-' + receipts.length)?.scrollIntoView({ block: 'nearest' }))
  }
  function removeReceipt() {
    if (saving) return
    const name = receipts[target]
    return commit(items.filter(item => receiptName(item) !== name), {
      receipts: receipts.filter(receipt => receipt !== name), undo: '已删除账目',
    })
  }
  function replace(item: Item) {
    if (receiptName(item) !== receiptName(items[target])) return insert([item], members, target)
    return commit(items.map((entry, index) => index === target ? item : entry))
  }
  async function saveItem(item: Item) {
    const mismatch = item.parts.some((part, index) => part.review && !current.parts[index].review)
    const saved = await replace(item)
    if (saved && mismatch) requestAnimationFrame(() => notify('金额已保存，原分配与新金额不符，请重新分配。'))
    return saved
  }
  function removeCurrent() {
    return commit(items.filter((_, index) => index !== target), { undo: current.coupon ? '已删除优惠券' : '已删除条目' })
  }
  function insert(entries: Item[], nextMembers: string[], remove?: number) {
    const remaining = items.filter((_, index) => index !== remove)
    const receipt = receiptName(entries[0])
    let offset = remaining.length
    while (offset && receiptName(remaining[offset - 1]) !== receipt) offset--
    if (!offset) offset = remaining.length
    remaining.splice(offset, 0, ...entries)
    return commit(remaining, { members: nextMembers, focus: offset })
  }
  function quick(index: number, position: number, name: string) {
    setSelection(previous => {
      const base = previous ?? bill.project
      const changed = [...base.items]
      const parts = [...changed[index].parts]
      const currentPart = parts[position]
      const shares = { ...currentPart.shares, [name]: 1 }
      const legacy = currentPart.mode !== 'manual' && Object.keys(currentPart.locked).length > 0
      const locked = legacy && !currentPart.review ? Object.fromEntries(Object.entries(result.rows[index].parts[position].allocations)
        .map(([person, cents]) => [person, (cents / 100).toFixed(2)])) : { ...currentPart.locked }
      if (Object.hasOwn(currentPart.shares, name)) { delete shares[name]; delete locked[name] }
      const order = currentPart.order?.filter(person => Object.hasOwn(shares, person))
      const mode = legacy ? 'manual' : currentPart.mode
      parts[position] = { ...currentPart, mode, shares, locked, order, review: mode !== 'equal' }
      changed[index] = { ...changed[index], parts }
      return { ...base, items: changed, settled: false }
    })
  }
  function combine(index: number) {
    const merged = combineParts(items[index], result.rows[index].parts)
    if (merged.note.length > 200) return notify('分组备注合计超过 200 字，请先精简备注后组合')
    if (Object.values(merged.shares).some(weight => weight > 99999)) return notify('合并后的个人份数超过 99999，请先调整份数')
    return commit(items.map((item, offset) => offset === index ? { ...item, parts: [merged] } : item), { undo: '已组合条目' })
  }
  function showImport(dropped: File[] = []) {
    if (saving || dialog) return
    preview.hide(); setAdding(false); setFiles(dropped)
    go(`${bill.id}/import`)
  }
  async function importItems(batches: ImportBatch[]) {
    const nextMembers = [...new Set([...members, ...batches.flatMap(batch => batch.members)])]
    if (nextMembers.length > 32) return notify('导入后超过 32 名成员，请检查姓名')
    const imported = batches.flatMap(({ items, receipt }) => items.map(({ shares, amount, locked = {}, ...item }): Item => {
      const mode = item.coupon ? (Object.keys(locked).length ? 'manual' : 'spend')
        : Object.values(shares).some(weight => weight !== 1) ? 'ratio' : 'equal'
      return { ...item, receipt, adjustment: false, parts: [{ ...emptyPart(item.quantity), shares, locked, mode }] }
    }))
    if (!imported.length || saving) return
    if (items.length + imported.length > 2000) return notify('每张账单最多 2000 个条目，请减少导入数量')
    if (partCount + imported.length > 10000) return notify('每张账单最多 10000 笔，请减少导入数量')
    const groups = new Map<string, Item[]>()
    for (const entry of [...items, ...imported]) {
      const name = receiptName(entry)
      if (!groups.has(name)) groups.set(name, [])
      groups.get(name)!.push(entry)
    }
    const changed = [...groups.values()].flat()
    const focus = changed.indexOf(imported.find(isPending) || imported[0])
    if (await commit(changed, { members: nextMembers, focus, undo: `已导入 ${imported.length} 项` })) {
      location.replace(`#/${bill.id}`)
    }
  }
  function checkout() {
    close(); preview.hide()
    if (adding) return formFocus()
    if (result.pending) {
      const unassigned = items.findIndex(isPending)
      if (unassigned >= 0) return jumpTo(unassigned, true)
      notify('优惠券所在账目没有正消费金额，请添加商品或改用自定义金额')
      return jumpTo(items.findIndex((_, index) => pending(index)), true)
    }
    go(`${bill.id}/settlement`)
  }
  function formFocus() {
    requestAnimationFrame(() => {
      const form = document.querySelector<HTMLFormElement>('.inline-item')
      form?.scrollIntoView({ block: 'nearest' })
      if (!form?.contains(document.activeElement)) form?.querySelector('input')?.focus({ preventScroll: true })
    })
  }
  if (importing) return <ImportPage bill={bill} jobId={jobId} initialFiles={files} busy={saving} submit={importItems} />
  function receiptHeader(name: string) {
    const index = receipts.indexOf(name)
    const theme = memberTheme(index)
    return <header key={'receipt-' + name} id={'receipt-' + index} className="receipt-bar flex"
      style={{ color: theme.text, backgroundColor: theme.tint, borderLeftColor: theme.stripe }}>
      <ReceiptText /><strong>{name}</strong>
      <button className="icon delete-bill" aria-label={'删除账目 ' + name} title="删除此账目" disabled={saving}
        onClick={() => open('remove-receipt', index)}><Trash2 /></button>
      <span className="push">小计 {yuan(subtotals.get(name) ?? 0)}</span>
    </header>
  }
  const assigned = sum(result.totals)
  const checkoutButton = <button className="btn primary large" disabled={!items.length || saving} aria-busy={saving && !!items.length} onClick={checkout}>
    结果清单<ArrowRight />
  </button>
  const addMembers = <button className="link" disabled={saving} onClick={() => open('setup')}><UserRoundPlus />添加成员</button>
  const cart = (surface: 'panel' | 'dialog') => <>
    <header className="flex"><ShoppingBasket /><h2>分配汇总</h2><span className="push">{members.length} 人</span></header>
    <div className={`progress-track${result.pending ? '' : ' complete'}`} role="progressbar" aria-label="分配进度" aria-valuenow={partCount - result.pending} aria-valuemax={partCount || 1}>
      <div style={{ width: `${100 * (partCount - result.pending) / (partCount || 1)}%` }} />
    </div>
    {members.length ? <div className="cart-people">{members.map(name => preview.person(name, surface))}</div> : <div className="cart-empty">{addMembers}</div>}
    <div className="cart-footer">
      {result.pending > 0 && <div className="flex pending-sum">待分配 · {result.pending} 笔<span className="push">{yuan(result.total - assigned)}</span></div>}
      <div className="flex">账单合计<strong className="push">{yuan(result.total)}</strong></div>
      {checkoutButton}
    </div>
  </>
  return <main className="wrap editor" aria-busy={saving} onFocus={selectNumericInput}>
    <div className="page-heading" ref={headingRef}>
      <div className="flex project-heading"><h1 title={project.title}>{project.title}</h1>
        {members.length ? <button className="plain project-settings" title="编辑账单和参与成员" aria-label="账单设置" disabled={saving}
          onClick={() => open('setup')}><Faces members={members} limit={members.length} /></button> : addMembers}
      </div>
      <div className="tools">
        {(!!result.pending || pendingRows) && <button className={'filter' + (pendingRows ? ' on' : '')} aria-label={filterLabel} title={filterLabel} onClick={() => {
          setPendingRows(pendingRows ? undefined : items.map((_, index) => index).filter(pending))
          setPage(0)
        }}>
          {pendingRows ? <><X /><span>显示全部</span></> : <><ListFilter /><span>待分配</span>{result.pending}</>}</button>}
        <button className="btn import-button" aria-label="导入账单" title={recognizing ? '查看识别进度' : '识别图片或上传 Excel'} disabled={saving} onClick={() => showImport()}>
          {recognizing ? <><LoaderCircle className="spinner" /><span>正在识别</span></> : <><FileUp /><span>导入账单</span></>}
        </button>
      </div>
    </div>
    <div className="workspace">
      <div className="bill-column">
        <section className={'panel item-list' + (dragging ? ' dragging' : '')}
          style={{ '--price-width': `${priceWidth}px`, '--member-count': members.length } as CSSProperties}
          onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }}
          onDrop={event => { event.preventDefault(); setDragging(false); showImport(Array.from(event.dataTransfer.files)) }}>
          {rows.slice(now * pageSize, (now + 1) * pageSize).map(({ receipt, index }, offset, visible) => {
            const showReceipt = !offset || visible[offset - 1].receipt !== receipt
            if (index === undefined) return receiptHeader(receipt)
            const item = items[index]
            const row = result.rows[index]
            const grouped = item.parts.length > 1
            const discount = item.discount ? grossCents(item) - row.amount : 0
            const multiple = Number(item.quantity) > 1
            const edit = () => open('edit', index)
            const split = () => {
              if (!multiple) return notify('无法继续拆分')
              if (grouped) return notify('请先组合，再重新拆分')
              if (!Number.isInteger(Number(item.quantity))) return notify('只能按整数件拆分')
              if (partCount >= 10000) return notify('每张账单最多 10000 笔')
              open('split', index)
            }
            const description = <div className="description">
                <ItemTitle name={item.name} disabled={saving} edit={edit} info={preview.info(item.name)} />
                {item.coupon ? <span className="coupon-tag"><TicketPercent />优惠券</span> : <div className="unit-line">
                  <button className="unit-price" title="修改单价" disabled={saving} onClick={edit}>{item.price ? `¥${item.price}` : '—'}</button>
                  <button className="quantity" title="拆分条目" disabled={saving} onClick={split}>× {item.quantity}</button>
                </div>}
                {(item.note || (!grouped && item.parts[0].note)) && <div className="note text-note">{[item.note, !grouped && item.parts[0].note].filter(Boolean).join(' · ')}</div>}
              </div>
            const amount = <button className={'amount ' + (item.coupon ? 'red' : '')} title="修改金额"
                disabled={saving} onClick={edit}><span className="price-value">{yuan(row.amount)}</span>
                {discount > 0 && <span className="discount" title={`已减免 ${yuan(discount)}`}>
                  {item.discount.endsWith('%') ? <><span className="muted">{money(discount)}</span><span>-{item.discount}</span></> : `-${money(discount)}`}
                </span>}
              </button>
            const children = item.parts.map((part, position) => {
              const resultPart = row.parts[position]
              const spend = part.mode === 'spend'
              const basis = resultPart.basis || {}
              const basisTotal = sum(basis)
              const combination = allocationText(resultPart.allocations)
              const related = preview.member && Object.hasOwn(spend ? resultPart.allocations : part.shares, preview.member)
              const id = grouped ? `item-${index}-${position}` : `item-${index}`
              const mode = Object.keys(part.locked).length ? 'manual' : part.mode
              const allocate = () => item.coupon || Object.keys(part.shares).length ? open('allocate', index, position) : notify('请先选择参与分配的成员')
              return <div key={id} id={id} tabIndex={-1} className={`item-grid item-row${grouped ? ' split-child' : ''}${related ? ' related' : ''}${part.review ? ' needs-review' : ''}`}>
                {grouped ? <><div className="description"><span className="child-label">第 {position + 1} 组 × {part.quantity}</span>
                  {part.note && <div className="note">{part.note}</div>}</div>
                  <button className="amount" title="编辑条目总金额" disabled={saving} onClick={edit}>{yuan(resultPart.amount)}</button></> : <>{description}{amount}</>}
                <div className="assignment">
                  <div className="assign-cell">
                    {!members.length ? addMembers : spend ? <div className="chips">
                      {basisTotal ? members.filter(person => Object.hasOwn(basis, person)).map(person =>
                        <span className="chip automatic" data-tone={memberTone(person)} key={person} data-preview={preview.member === person || undefined}
                          title={`${person} ${yuan(resultPart.allocations[person])}`}><ShortName name={person} peers={members} />{percentage(basis[person], basisTotal)}</span>)
                        : <span className="coupon-wait">{incompleteReceipts.has(receipt) ? '等待商品分配' : '暂无可分摊消费'}</span>}
                    </div> : <MemberButtons members={members} shares={part.shares} amounts={resultPart.allocations} highlight={preview.member}
                      disabled={busy && !selection} toggle={name => quick(index, position, name)} />}
                  </div>
                  <button className={'method' + (part.review ? ' invalid' : '')} disabled={saving || !members.length} aria-busy={saving && !!members.length}
                    title={part.review ? reviewMessage(part, resultPart.amount) : combination || '设置分配方式'} onClick={allocate}>
                    <span className="mode flex" data-mode={mode}>{item.coupon && mode === 'manual' ? '自定义金额' : modeLabel[mode]}<ChevronDown /></span>
                    {part.review ? <span className="combination">分配错误，请修改</span> : !!combination && <span className="combination">{combination}</span>}
                  </button>
                </div>
              </div>
            })
            return <Fragment key={index}>
              {showReceipt && <>
                {receiptHeader(receipt)}
                <div className="item-grid table-label"><span>条目名称</span><span>金额</span><span>参与分配</span><span>分配方式</span></div>
              </>}
              {!grouped ? children[0] : <div className="split-family">
              <div className="item-grid item-row split-parent" id={`item-${index}`} tabIndex={-1}>
                {description}{amount}<div className="assign-cell">共 {item.parts.length} 组</div>
                <button className="method merge-button" disabled={saving} title="组合各组分配" onClick={() => combine(index)}><Merge />组合</button>
              </div>{children}</div>}
            </Fragment>
          })}
          {adding ? <ItemForm members={members} receipts={receipts} busy={saving} draftKey={draftKey} close={() => setAdding(false)}
            submit={async (item, more) => {
              if (!await insert([item], members)) return false
              if (more) formFocus()
              else setAdding(false)
              return true
            }} /> : <div className="add-actions">
            <button className="add-line" title="添加条目" onClick={() => { setAdding(true); formFocus() }}><Plus />添加条目</button>
            <button className="add-line" title="添加优惠券" disabled={saving} onClick={() => open('coupon')}><TicketPercent />添加优惠券</button>
          </div>}
          {last > 0 && <div className="pager flex">
            <button className="btn push" onClick={() => { setPage(now - 1); window.scrollTo(0, 0) }} disabled={!now}>上一页</button>
            {now + 1} / {last + 1}<button className="btn" disabled={now === last} onClick={() => { setPage(now + 1); window.scrollTo(0, 0) }}>下一页</button>
          </div>}
        </section>
        {!adding && <button className="btn add-receipt" disabled={saving} onClick={() => open('add-receipt')}>
          <FilePlus2 />添加新账单
        </button>}
      </div>
      <aside className="cart panel">{cart('panel')}</aside>
    </div>
    <div className="mobile-cart"><button className="plain" onClick={() => open('cart')}><ShoppingBasket />已分配 {yuan(assigned)}<ChevronRight /></button>
      <div className="compact-totals">{members.map(name => preview.person(name, 'compact'))}</div>{checkoutButton}</div>
    {dialog === 'setup' && <ProjectModal roster={roster} project={project} close={close} submit={save} saveRoster={saveRoster} />}
    {dialog === 'add-receipt' && <NewReceipt receipts={receipts} busy={saving} close={close} submit={addReceipt} />}
    {dialog === 'remove-receipt' && <Confirm close={close} title="删除账目" ok="确认删除" confirm={removeReceipt}>
      确认删除「{receipts[target]}」{subtotals.has(receipts[target]) && <>及其中的全部 {items.filter(item => receiptName(item) === receipts[target]).length} 个条目</>}？
    </Confirm>}
    {dialog === 'coupon' && <CouponForm close={close} members={members} receipts={receipts} busy={saving} submit={item => insert([item], members)} />}
    {dialog === 'edit' && (current.coupon
      ? <CouponForm close={close} members={members} receipts={receipts} busy={saving} item={current} submit={replace} remove={removeCurrent} />
      : <ItemForm close={close} members={members} receipts={receipts} busy={saving} item={current} submit={saveItem} remove={removeCurrent} />)}
    {dialog === 'split' && <SplitForm item={current} busy={saving} amount={result.rows[target].amount} available={10001 - partCount}
      close={close} submit={parts => commit(items.map((item, index) => index === target ? { ...item, parts } : item), { undo: '已拆分条目' })} />}
    {dialog === 'allocate' && <Allocation name={partName(current, partIndex)} part={current.parts[partIndex]} busy={saving}
      members={members}
      result={result.rows[target].parts[partIndex]} close={close}
      submit={next => replace({ ...current, parts: current.parts.map((part, position) => position === partIndex ? next : part) })} />}
    {dialog === 'cart' && <Modal title="分配汇总" close={() => { preview.hide(); close() }}><div className="cart mobile-sheet">{cart('dialog')}</div></Modal>}
    {preview.render()}
    {undo?.version === bill.version && !dialog && <div role="status" className="toast undo-toast">{undo.label}
      <button className="link" disabled={saving} onClick={restore}><Undo2 />撤销</button>
      <button className="icon" title="关闭提示" onClick={() => setUndo(undefined)}><X /></button>
    </div>}
  </main>
}
