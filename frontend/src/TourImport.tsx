import { useEffect, useState } from 'react'
import { ArrowLeft, CircleCheck, ListChecks, LoaderCircle, ScanLine } from 'lucide-react'
import { emptyPart, money, yuan, type Item } from './model'
import { asInput, initialPrice, pricePreview } from './pricing'
import { ReceiptPhoto } from './ReceiptPhoto'
import { couponPrefix, ReceiptReview } from './ReceiptReview'
import type { ReadyRow, ReviewChanges, ReviewRow } from './recognition'
import { products, shop, title as picnicTitle, total } from './tourData'
import './import.css'
import './tour-import.css'

const initialRows = products.map(({ name, price, quantity }, index) => ({
  seq: index + 1, certain: true, name, price: asInput(price), quantity: String(quantity),
  amount: asInput(price * quantity), discount: '', note: '',
}))

function reviewed(row: ReviewRow): ReadyRow {
  const name = row.name.trim()
  const coupon = couponPrefix.test(name)
  const preview = pricePreview(initialPrice(row.price, row.quantity, row.discount))
  const cents = preview.amount ?? Math.round(Number(row.amount) * 100)
  const amount = coupon ? -Math.abs(cents) : cents
  return { ...row, item: {
    name: name.replace(couponPrefix, '').trim() || '优惠券', coupon, amount, shares: {},
    price: coupon ? asInput(amount) : row.price, quantity: coupon ? '1' : row.quantity,
    discount: row.discount, note: row.note.trim(),
  } }
}

function receiptImage() {
  const rows = products.map(({ name, price, quantity }, index) => `
    <g transform="translate(0 ${260 + index * 52})">
      <text x="38">${name}</text>
      <text x="320" text-anchor="end">${money(price)}</text>
      <text x="394" text-anchor="middle">${quantity}</text>
      <text x="538" text-anchor="end">${money(price * quantity)}</text>
    </g>`).join('')
  const image = `<svg xmlns="http://www.w3.org/2000/svg" width="576" height="624" viewBox="0 0 576 624"
    font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="26" fill="#253a37">
    <path fill="#fffefa" d="M0 0 ${'l12 10 12 -10 '.repeat(24)}V624 ${'l-12 -10 -12 10 '.repeat(24)}Z"/>
    <circle cx="180" cy="61" r="18" fill="#f59d42"/>
    <path d="M124 87l32-44 19 26 10-12 21 30zM137 94h58l-9 7h-40z" fill="#25755d"/>
    <text x="224" y="89" font-size="48" font-weight="bold" letter-spacing="7">${shop}</text>
    <text x="288" y="141" text-anchor="middle" fill="#566e67" font-size="23" letter-spacing="3">${picnicTitle} · 教程小票</text>
    <path d="M36 168H540M36 218H540M36 398H540M36 483H540" fill="none" stroke="#8a9e97" stroke-dasharray="8 6" stroke-width="2"/>
    <g fill="#566e67" font-size="22">
      <text x="38" y="201">商品</text><text x="320" y="201" text-anchor="end">单价</text>
      <text x="394" y="201" text-anchor="middle">数量</text><text x="538" y="201" text-anchor="end">小计</text>
    </g>
    ${rows}
    <g font-size="36" font-weight="bold"><text x="38" y="453">实付</text><text x="538" y="453" text-anchor="end">${yuan(total)}</text></g>
    <path d="M112 535H464" stroke="#253a37" stroke-width="52" stroke-dasharray="6 3 3 7 9 2 3 4 5 7 3 2 8 4 2 3"/>
    <text x="288" y="594" text-anchor="middle" font-size="20" letter-spacing="6">欢迎下次光临</text>
  </svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(image)
}

type Props = {
  close: () => void; submit: (items: Item[], receipt: string) => void; guided: boolean
}

export function TourImport({ close, submit, guided }: Props) {
  const [image] = useState(receiptImage)
  const [count, setCount] = useState(guided ? initialRows.length + 1 : -1)
  const [title, setTitle] = useState(shop)
  const [review, setReview] = useState<ReviewChanges>({ items: initialRows, uncertain: [], skipped: [] })
  const receipt = title.trim()
  const phase = count < 0 ? 'ready' : count > products.length ? 'done' : 'stream'
  const result = {
    items: review.items.slice(0, Math.max(0, count)).map(reviewed),
    uncertain: review.uncertain.map(reviewed), skipped: review.skipped.map(reviewed),
  }
  const subtotal = result.items.reduce((sum, row) => sum + row.item.amount, 0)
  const pending = result.uncertain.length

  useEffect(() => {
    if (phase !== 'stream') return
    const timer = window.setTimeout(() => setCount(count + 1), count === 0 ? 1050 : 680)
    return () => window.clearTimeout(timer)
  }, [count, phase])

  function importItems() {
    const items = result.items.map(({ item: { shares, amount, ...item } }): Item => ({
      ...item, receipt, adjustment: false,
      parts: [{ ...emptyPart(item.quantity), mode: item.coupon ? 'spend' : 'equal' }],
    }))
    submit(items, receipt)
  }

  return <main className="wrap import-page tour-import" data-tour-phase={phase}>
    <div className="page-heading">
      <button className="plain" onClick={close}><ArrowLeft />{guided ? '返回' : '返回账单'}</button>
    </div>
    <section className="panel import-source">
      <header className="flex">
        <div className="import-title flex">
          <h1>{phase === 'ready' ? '导入账单' : '识别详情'}</h1>
          <span className="job-meta">1 张图片 · 模拟识别</span>
        </div>
      </header>
      <div className="photo-strip flex">
        <ReceiptPhoto thumbnail={image} label={`预览${shop}小票`} />
        {phase === 'ready' && <button className="btn primary push" data-tour="recognize" onClick={() => setCount(0)}>
          <ScanLine />开始识别
        </button>}
        {phase === 'stream' && <span className="job-progress flex push" role="status">
          <LoaderCircle className="spinner" />{count ? '正在识别' : '正在等待识别'}
        </span>}
        {phase === 'done' && <span className="job-status flex push" data-status="completed" role="status"><CircleCheck />已识别</span>}
      </div>
    </section>
    {phase !== 'ready' && <div data-tour="stream" aria-live="polite">
      {count === 0 ? <section className="receipt-review panel">
        <div className="review-group"><h3 className="flex"><ListChecks />识别条目<span>0</span></h3></div>
      </section> : <ReceiptReview job={{ id: 'tutorial', status: phase === 'done' ? 'completed' : 'streaming', result }}
        busy={false} saveError="" change={async next => { setReview(next); return true }} />}
    </div>}
    {phase === 'done' && <footer className="import-footer panel" data-tour="import-ready">
      <div className="import-summary" aria-live="polite">
        <strong>{result.items.length} 项 · {yuan(subtotal)}</strong>
        {!!pending && <span className="muted">{pending} 项待确认</span>}
      </div>
      <div className="import-target">
        <label className="receipt-select">新建账单
          <input aria-label="账单名称" placeholder="账单名称" maxLength={48} value={title} aria-invalid={!receipt}
            onChange={event => setTitle(event.target.value)} />
        </label>
        {!receipt && <span className="red" role="alert">请填写账单名称</span>}
      </div>
      <button className="btn primary" data-tour="import-confirm" disabled={!receipt || !!pending || !result.items.length} onClick={importItems}>导入</button>
    </footer>}
  </main>
}
