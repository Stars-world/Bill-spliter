import { useEffect, useLayoutEffect, useState } from 'react'
import { ArrowLeft, BookOpen, X } from 'lucide-react'
import { Editor, type EditorLesson } from './Editor'
import { Settlement } from './Settlement'
import { TourImport } from './TourImport'
import * as picnic from './tourData'
import { lessons, TourGuide } from './TourGuide'
import { PreviewOnly } from './ui'
import { useTourTransition } from './useTourTransition'
import { withItems, type Entry, type Save } from './billDraft'
import { calculate } from './calculate'
import type { Bill, Item, Project } from './model'
import './tutorial.css'

function localBill(project: Project, version = 1): Bill {
  const next = withItems(project, project.items)
  const now = new Date()
  const updated = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString()
  return { id: 'tutorial', version, updated, project: next, result: calculate(next) }
}

type View = 'editor' | 'import' | 'settlement'

export default function Tutorial({ exit, exiting }: { exit: () => void; exiting: boolean }) {
  const [pages, setPages] = useState(() => [localBill({
    title: picnic.title, members: [...picnic.members], receipts: [], items: [], settled: false,
  })])
  const [changes, setChanges] = useState<Bill>()
  const [practice, setPractice] = useState<View>()
  const [entry, setEntry] = useState<Entry>()
  const [roster, setRoster] = useState<string[]>([])
  const [message, notify] = useState('')
  const page = pages.length - 1
  const step = practice ? undefined : lessons[page]?.[0]
  const bill = changes ?? pages[page]
  const view = practice ?? (step === 'import' ? 'import' : step === 'filter' || !step ? 'settlement' : 'editor')
  const image = !practice && !step

  useLayoutEffect(() => { window.scrollTo(0, 0); notify('') }, [step, view])
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => notify(''), 3500)
    return () => window.clearTimeout(timer)
  }, [message])

  function previous() {
    setChanges(undefined)
    setPages(pages.slice(0, -1))
  }
  function advance(project = bill.project) {
    if (step === 'import') project = picnic.project()
    if (step === 'edit') project = picnic.splitJuice(project)
    if (step === 'allocate') project = picnic.priceBasket(project, { 小满: '10', 阿泽: '20', 可可: '20', 南星: '30' })
    setChanges(undefined)
    setPages([...pages, localBill(project, bill.version + 1)])
  }
  const { root, next } = useTourTransition(advance, exiting)
  const lesson: EditorLesson = {
    sweep: step !== 'sweep' ? undefined : success => {
      if (success && Object.keys(bill.project.items[0].parts[1].shares).length) return advance()
      setChanges(undefined)
      notify('先长按一个人名，再横向滑过另一个人名。')
    },
    allocation: step !== 'swap' && step !== 'merge' ? undefined : {
      index: 1,
      acceptDrop(source, target) {
        const merge = step === 'merge'
        if (source.person === '小满' && target?.person === '阿泽' && target.merge === merge) return true
        notify(merge ? '把小满的气泡拖到阿泽的金额气泡上，合并金额。' : '拖到阿泽那一行，避开气泡。')
        return false
      },
      transferred: amounts => advance(picnic.priceBasket(bill.project, amounts)),
    },
  }
  const save: Save = async (project, draft) => {
    if (!practice && step !== 'sweep') return
    try {
      const next = localBill(project, bill.version + 1)
      setChanges(next)
      if (draft) setEntry(draft.entry)
      return next
    } catch (error) { notify((error as Error).message) }
  }
  async function importItems(items: Item[], title: string) {
    if (!practice) return
    const { project } = bill
    let receipt = title
    let number = 2
    while (project.receipts.includes(receipt)) receipt = title + ' ' + number++
    const imported = items.map(item => ({ ...item, receipt }))
    if (await save({ ...project, items: [...project.items, ...imported] })) setPractice('editor')
  }
  function navigate(path: string) {
    if (!practice) return
    if (path.endsWith('/import')) setPractice('import')
    if (path.endsWith('/settlement')) setPractice('settlement')
  }
  const back = practice ? () => setPractice('editor') : exit
  return <div ref={root} className="tutorial" data-guided={step} onSubmitCapture={event => {
    if (step) { event.preventDefault(); event.stopPropagation() }
  }}>
    <header className="top" onClick={event => {
      if ((event.target as Element).closest('a')) { event.preventDefault(); exit() }
    }}><div className="wrap">
      <a className="brand" href="#/"><img alt="爱拼拼" src="/brand.svg" width="1668" height="486" /></a>
      <a className="back" href="#/" title="退出并重置教程"><ArrowLeft />全部账单</a>
      <span className="spacer" />
      <span className="practice-label flex"><BookOpen />教程账单</span>
    </div></header>
    <PreviewOnly.Provider value={!!step}>
      {view === 'import' ? <TourImport guided={!!step} close={back} submit={importItems} />
        : view === 'settlement' ? <Settlement bill={bill} practice={{
          back, guided: !!step, finishTour: image ? () => setPractice('settlement') : undefined,
        }} />
        : <Editor key={step} bill={bill} lesson={step ? lesson : undefined} importing={false} recognizing={false} busy={false}
            roster={roster} saveRoster={async members => {
              if (!practice) return false
              setRoster(members)
              return true
            }} save={save}
            notify={notify} entry={entry} changeEntry={setEntry} navigate={navigate} />}
    </PreviewOnly.Provider>
    {step && !exiting && <TourGuide key={step} page={page} feedback={message} exit={exit}
      previous={page ? previous : undefined} next={next} />}
    {practice && message && <div className="toast" role="alert">{message}
      <button className="icon" title="关闭提示" onClick={() => notify('')}><X /></button></div>}
  </div>
}
