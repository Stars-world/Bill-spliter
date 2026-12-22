import { useCallback, useMemo, useState, type CSSProperties } from 'react'
import { ArrowLeft, Download, Eye, EyeOff, ReceiptText } from 'lucide-react'
import { memberTheme, type ExportReport } from './exportPng'
import { ExportPreview } from './ExportPreview'
import { go, reportFor, visibleReport, yuan, type Bill } from './model'
import { ShortName } from './ui'
import './settlement.css'

function memberStyle(index: number) {
  const { text, stripe, tint } = memberTheme(index)
  return { '--member-text': text, '--member-stripe': stripe, '--member-tint': tint } as CSSProperties
}

function LineName({ name }: { name: string }) {
  const [expanded, setExpanded] = useState(false)
  return <button className="receipt-line-name" title={name} aria-expanded={expanded}
    onClick={() => setExpanded(!expanded)}>{name}</button>
}

export function Details({ member, peers }: { member: ExportReport['members'][number]; peers?: string[] }) {
  return <section className="details">
    <header className="flex"><h3 aria-label={member.name}><ShortName name={member.name} peers={peers} /></h3>
      <strong className="push">{yuan(member.total)}</strong></header>
    {member.lines.length ? <table aria-label={`${member.name}的分摊明细`}>
      <thead><tr><th>账单条目</th><th>条目金额</th><th>分配比例</th><th>分摊金额</th></tr></thead>
      <tbody>{member.lines.map((line, index) => <tr key={index}>
        <td><div className="receipt-line">{line.adjustment && <span className="tag">矫正</span>}<LineName name={line.name} /></div>
          {line.note && <div className="note">{line.note}</div>}</td>
        <td className={line.coupon ? 'red' : ''}>{yuan(line.amount)}</td>
        <td className={line.fraction === '指定金额' ? 'highlight' : ''}>{line.fraction}</td>
        <td className={line.coupon ? 'red' : ''}><strong>{yuan(line.allocated)}</strong></td>
      </tr>)}</tbody>
    </table> : <div className="no-lines">未参与分摊</div>}
  </section>
}

type SettlementProps = { bill: Bill } & (
  { onUpdated: (bill: Bill) => void; practice?: never } |
  { onUpdated?: never; practice: { back: () => void; guided: boolean; finishTour?: () => void } }
)

export function Settlement({ bill, onUpdated, practice }: SettlementProps) {
  const report = useMemo(() => reportFor(bill), [bill])
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())
  const visible = useMemo(() => visibleReport(report, hidden), [report, hidden])
  const [preview, setPreview] = useState<ExportReport>()
  const image = practice?.finishTour ? visible : preview
  const refreshBill = useCallback((latest: Bill) => {
    setPreview(undefined)
    setHidden(previous => {
      if (!previous.size) return previous
      const selected = new Set(bill.project.members.filter(name => !previous.has(name)))
      return new Set(latest.project.members.filter(name => !selected.has(name)))
    })
    onUpdated?.(latest)
  }, [bill, onUpdated])
  function toggleMember(name: string) {
    setHidden(previous => {
      const next = new Set(previous)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }
  return <main className="wrap settlement">
    <div className="flex page-heading">
      <button className="plain" onClick={practice?.back ?? (() => go(bill.id))}><ArrowLeft />返回账单</button>
      <button className="btn primary push" onClick={() => setPreview(visible)} disabled={!visible.members.length}
        title={visible.members.length ? `导出当前显示的 ${visible.members.length} 人` : '请选择要导出的成员'}>
        <Download />导出图片</button>
    </div>
    <section className="panel">
      <div className="receipt-head">
        <div><div className="flex"><ReceiptText />结果清单 · {report.date}</div><h1>{report.title}</h1></div>
        <div className="total-block" aria-live="polite"><span>合计 · {visible.members.length} 人 · {visible.itemCount} 笔</span><strong>{yuan(visible.total)}</strong></div>
      </div>
      <div className="member-jump" role="group" aria-label="选择显示和导出的成员">
        {report.members.map(member => {
          const shown = !hidden.has(member.name)
          const Visibility = shown ? Eye : EyeOff
          return <button key={member.name} style={memberStyle(member.index)} title={`${shown ? '隐藏' : '显示'}${member.name}的明细`}
            disabled={practice?.guided && shown && visible.members.length === 1}
            aria-pressed={shown} aria-label={`${member.name}，${yuan(member.total)}`} onClick={() => toggleMember(member.name)}>
            <span><ShortName name={member.name} peers={bill.project.members} /></span>
            <strong>{yuan(member.total)}</strong><Visibility aria-hidden />
          </button>
        })}
      </div>
    </section>
    {!visible.members.length && <div className="no-selection flex">未选择成员<button className="link" onClick={() => setHidden(new Set())}>显示全部</button></div>}
    {visible.members.map(member => <div key={member.name} id={`member-${member.index}`} className="panel receipt-member" style={memberStyle(member.index)}>
      <Details member={member} peers={bill.project.members} />
    </div>)}
    {image && <ExportPreview source={practice ? undefined : bill} report={image} close={() => setPreview(undefined)}
      onUpdated={refreshBill} onComplete={practice?.finishTour} />}
  </main>
}
