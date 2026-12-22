import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, BookOpen, CircleAlert, FolderOpen, LoaderCircle, Plane, Plus, Soup, TentTree, Trash2, X } from 'lucide-react'
import { api, go, yuan, type Bill, type HomeData, type Notify, type Project, type SaveRoster, type Summary } from './model'
import { Confirm, Faces, Modal, ProjectModal, Roster } from './ui'
import { cacheDraft, changeProject, clearDraft, insertItems, modified as hasChanges, newEntry, openDraft, withItems, type Editing, type Entry, type Save } from './billDraft'
import { useBillNavigation } from './useBillNavigation'
import { useBillSync } from './useBillSync'
import { Editor } from './Editor'
import { Settlement } from './Settlement'
import * as picnic from './tourData'
import './style.css'

const Tutorial = lazy(() => import('./Tutorial'))

function modified(updated: string) {
  const date = new Date(updated)
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`
  if (minutes < 10080) return `${Math.floor(minutes / 1440)} 天前`
  return date.toLocaleDateString('zh-CN')
}

let homeScroll = 0

function Home({ data, refresh, notify, saveRoster, active }: {
  data: HomeData; refresh: () => void; notify: Notify; saveRoster: SaveRoster; active: string[]
}) {
  const [dialog, setDialog] = useState<Summary | 'create' | null>(null)
  const creating = useRef(false)
  useLayoutEffect(() => {
    window.scrollTo(0, homeScroll)
    return () => { homeScroll = window.scrollY }
  }, [])
  const close = () => setDialog(null)
  async function create(project: Project) {
    if (creating.current) return false
    creating.current = true
    try {
      const { id } = await api<{ id: string }>('projects', 'POST', project)
      go(id)
      return true
    } catch (error) { notify((error as Error).message); return false }
    finally { creating.current = false }
  }
  async function remove() {
    if (!dialog || dialog === 'create') return
    try {
      await api(`projects/${dialog.id}?version=${dialog.version}`, 'DELETE')
      clearDraft(dialog.id)
      close(); refresh()
    } catch (error) { notify((error as Error).message) }
  }
  return <main className="wrap home">
    <section className="welcome">
      <h1 className="flex">全部账单<span className="count-pill">{data.projects.length}</span></h1>
      <button className="btn primary" onClick={() => setDialog('create')}><Plus />新建账单</button>
    </section>
    <section className="panel project-list">
      <div className="project-grid table-label"><span>账单名称</span><span>参与成员</span><span>账单条目</span>
        <span>总金额</span><span>修改时间</span></div>
      {data.projects.map(row => {
        const Icon = /露营|野餐/.test(row.title) ? TentTree : /火锅|餐|饭/.test(row.title) ? Soup :
          /旅|游|行/.test(row.title) ? Plane : FolderOpen
        return <div key={row.id} className="project-grid project-row">
          <div className="project-title">
            <a className="flex" href={`#/${row.id}`}>
              <span className="tile" data-tone={Icon === TentTree ? 2 : Icon === Soup ? 1 : Icon === Plane ? 5 : 4}><Icon /></span>
              <strong>{row.title}</strong>{row.demo && <span className="example">示例</span>}
            </a>
            <button className="icon delete-bill" title="删除此账单" disabled={active.includes(row.id)} aria-label={`删除账单 ${row.title}`} onClick={() => setDialog(row)}><Trash2 /></button>
            {active.includes(row.id) && <LoaderCircle className="spinner recognizing" aria-label="正在识别" />}
          </div>
          <Faces members={row.members} /><span className="count">{row.count} 项</span>
          <strong className="money">{yuan(row.total)}</strong>
          <time dateTime={row.updated} title={new Date(row.updated).toLocaleString('zh-CN')}>{modified(row.updated)}</time>
        </div>
      })}
      <div className="project-grid project-row tour-row">
        <div className="project-title">
          <a className="tour-link flex" href="#/tutorial">
            <span className="tile" data-tone="1"><BookOpen /></span>
            <strong>{picnic.title}</strong><span className="tour-tag">教程</span>
          </a>
        </div>
        <Faces members={picnic.members} /><span className="count">{picnic.products.length} 项</span>
        <strong className="money">{yuan(picnic.total)}</strong>
      </div>
    </section>
    {dialog === 'create' && <ProjectModal roster={data.members} submit={create} saveRoster={saveRoster} close={close} />}
    {dialog && dialog !== 'create' && <Confirm close={close} ok="确认删除" confirm={remove} title="删除账单">
      确定永久删除「{dialog.title}」及其中的所有条目吗？
    </Confirm>}
  </main>
}

function App() {
  const [home, setHome] = useState<HomeData>()
  const [editing, setEditing] = useState<Editing>()
  const [leaveError, setLeaveError] = useState('')
  const [cacheFailed, setCacheFailed] = useState(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  const [revision, setRevision] = useState(0)
  const [editorKey, setEditorKey] = useState(0)
  const editSequence = useRef(0)
  const [busy, setBusy] = useState(false)
  const dirty = !!editing && hasChanges(editing)
  const { route, navigate, destination, cancel, proceed, replace } = useBillNavigation(dirty, busy)
  const [activeJobs, setActiveJobs] = useState<string[]>([])
  const saving = useRef(false)
  const timer = useRef<number>(0)
  const notify = useCallback((text: string) => {
    setMessage(text || '操作失败，请重试')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 5500)
  }, [])
  const [id, section, jobId] = route.replace(/^#\/?/, '').split('/')
  const tutorial = id === 'tutorial'
  const current = editing?.bill.id === id ? editing?.bill : undefined
  const importing = section === 'import'
  const settle = section === 'settlement' && current && !dirty && !current.result.pending && current.project.items.length > 0
  const refreshSettlement = useCallback((bill: Bill) => {
    setEditing({ saved: bill, bill })
    requestAnimationFrame(() => notify(bill.result.pending || !bill.project.items.length
      ? '账单已更新，请先完成分配' : '账单已更新，请核对结果清单后重新导出'))
  }, [notify])
  const editorPage = !tutorial && !section && !!id
  const { session, offline } = useBillSync(editorPage ? current?.id : undefined, editorKey, editing, updateDraft, notify)
  const refresh = () => setRevision(value => value + 1)
  useEffect(() => {
    const root = document.documentElement
    const pointer = () => root.removeAttribute('data-keyboard')
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || event.key.startsWith('Arrow')) root.setAttribute('data-keyboard', '')
    }
    const preventZoom = (event: Event) => event.preventDefault()
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey && !event.defaultPrevented) event.preventDefault()
    }
    let start: Touch | undefined
    const touchStart = (event: TouchEvent) => {
      start = event.touches.length === 1 && window.scrollY <= 0 ? event.touches[0] : undefined
    }
    const blockPull = (event: TouchEvent) => {
      if (!start || !event.cancelable || event.touches.length !== 1 || window.scrollY > 0) return
      const current = event.touches[0]
      if (current.clientY - start.clientY <= Math.abs(current.clientX - start.clientX)) return
      for (const element of event.composedPath()) {
        if (element instanceof Element && element.scrollTop > 0) return
      }
      event.preventDefault()
    }
    if (!CSS.supports('overscroll-behavior-y', 'none')) {
      document.addEventListener('touchstart', touchStart, { passive: true })
      document.addEventListener('touchmove', blockPull, { passive: false })
    }
    document.addEventListener('pointerdown', pointer, true)
    document.addEventListener('keydown', keyboard, true)
    document.addEventListener('gesturestart', preventZoom, { passive: false })
    document.addEventListener('wheel', wheel, { passive: false })
    return () => {
      document.removeEventListener('pointerdown', pointer, true)
      document.removeEventListener('keydown', keyboard, true)
      document.removeEventListener('gesturestart', preventZoom)
      document.removeEventListener('wheel', wheel)
      document.removeEventListener('touchstart', touchStart)
      document.removeEventListener('touchmove', blockPull)
    }
  }, [])
  useLayoutEffect(() => {
    setMessage('')
    if (id) window.scrollTo(0, 0)
  }, [id, section, jobId])
  useEffect(() => {
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) { setEditorKey(value => value + 1); refresh() }
    }
    window.addEventListener('pageshow', resume)
    return () => window.removeEventListener('pageshow', resume)
  }, [])
  useEffect(() => {
    if (!busy && !(dirty && cacheFailed)) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, dirty, cacheFailed])
  useLayoutEffect(() => {
    if (current && section && !importing && !settle) replace(id)
  }, [current, section, importing, settle, id])
  useEffect(() => {
    if (tutorial) return
    let active = true
    const sequence = editSequence.current
    const initial = current
    setFailure('')
    if (initial && !editorPage) return
    Promise.all([api<HomeData>('home'), id ? api<Bill>(`projects/${id}`) : undefined])
      .then(([data, selected]) => {
        if (!active || sequence !== editSequence.current) return
        setHome(data)
        setCacheFailed(false)
        if (!selected) return setEditing(undefined)
        const state = editorPage ? openDraft(selected) : { saved: selected, bill: selected }
        if (initial && initial.version === selected.version && initial.updated === selected.updated && !dirty && !hasChanges(state)) return
        setEditorKey(value => value + 1)
        setEditing(state)
        if (hasChanges(state)) notify('已恢复本机草稿')
      })
      .catch(error => {
        if (!active || sequence !== editSequence.current) return
        if (initial) notify('未能获取最新版本，请检查网络连接')
        else setFailure(error.message)
      })
    return () => { active = false }
  }, [id, revision, editorPage])
  useEffect(() => {
    if (importing || tutorial) return
    const request = new AbortController()
    let timer: number
    async function check() {
      try {
        const { projects } = await api<{ projects: string[] }>('recognitions/active', 'GET', undefined, request.signal)
        if (request.signal.aborted) return
        setActiveJobs(previous => previous.join() === projects.join() ? previous : projects)
        timer = window.setTimeout(check, projects.length ? 2000 : 15000)
      } catch {
        if (!request.signal.aborted) timer = window.setTimeout(check, 5000)
      }
    }
    check()
    return () => { request.abort(); window.clearTimeout(timer) }
  }, [importing, id])
  useEffect(() => {
    const subpage = settle ? '结果清单' : importing ? (jobId ? '识别详情' : '导入账单') : ''
    document.title = tutorial ? '使用教程 · 爱拼拼' : current ? [current.project.title, subpage, '爱拼拼'].filter(Boolean).join(' · ') : '爱拼拼 · 全部账单'
  }, [current, settle, importing, jobId, tutorial])
  if (tutorial) return <Suspense fallback={<div className="empty" role="status">正在打开教程…</div>}>
    <Tutorial exit={() => navigate('')} exiting={!!destination} />
    {destination && <Confirm title="是否退出教程？" ok="退出教程" close={cancel} confirm={proceed} />}
  </Suspense>
  const saveRoster: SaveRoster = async members => {
    if (!home) return false
    try {
      const updated = await api<Pick<HomeData, 'members' | 'version'>>(`members?version=${home.version}`, 'PUT', { members })
      setHome(data => data && { ...data, ...updated })
      return true
    } catch (error) { notify((error as Error).message); return false }
  }
  function updateDraft(next: Editing) {
    editSequence.current++
    if (editing && editing.saved.version < next.saved.version) clearDraft(next.saved.id, editing.saved.version)
    setEditing(next)
    try {
      cacheDraft(next)
      setCacheFailed(false)
    } catch (error) {
      setCacheFailed(true)
      notify(error instanceof DOMException ? '浏览器无法缓存草稿，请在关闭前保存账单' : (error as Error).message)
    }
  }
  function changeEntry(entry?: Entry) {
    if (editing) updateDraft({ ...editing, entry })
  }
  async function persist(project: Project) {
    if (!editing || saving.current) return
    editSequence.current++
    saving.current = true; setBusy(true)
    try {
      const saved = importing
        ? await api<Bill>(`projects/${id}?version=${editing.saved.version}`, 'PUT', { ...project, settled: false })
        : await session.current!.commit(project)
      clearDraft(id, editing.saved.version)
      setEditing({ saved, bill: saved })
      setCacheFailed(false)
      return saved
    } finally { saving.current = false; setBusy(false) }
  }
  const save: Save = async (project, draft) => {
    if (!editing || saving.current) return
    try {
      if (importing) return await persist(withItems(project, project.items))
      const next = changeProject(editing, project)
      if (draft) next.entry = draft.entry
      session.current?.change(editing.bill.project, next.bill.project)
      updateDraft(next)
      return next.bill
    } catch (error) { notify((error as Error).message) }
  }
  function stay() {
    if (saving.current) return
    setLeaveError('')
    cancel()
  }
  async function leave(saveChanges: boolean) {
    if (!editing || !destination || saving.current) return
    setLeaveError('')
    let target = editing.saved
    if (saveChanges) {
      try {
        const { project } = editing.bill
        const candidate = editing.entry ? withItems(project, insertItems(project.items, [newEntry(editing.entry, project)]).items) : project
        const saved = await persist(candidate)
        if (!saved) return
        target = saved
      } catch (error) {
        setLeaveError((error as Error).message)
        return
      }
    } else {
      editSequence.current++
      clearDraft(id, editing.saved.version)
      setCacheFailed(false)
      setEditing({ bill: target, saved: target })
    }
    session.current?.leave()
    if (destination.hash === '#/' + id + '/settlement' && (target.result.pending || !target.project.items.length)) {
      setEditorKey(value => value + 1)
      cancel()
      notify('账单尚未完成分配，暂时无法查看结果清单')
      return
    }
    proceed()
  }
  function homeLink(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    navigate('')
  }
  return <>
    <header className="top"><div className="wrap">
      <a className="brand" href="#/" onClick={homeLink}><img alt="爱拼拼" src="/brand.svg" width="1668" height="486" /></a>
      {current && !section && <a className="back" href="#/" onClick={homeLink}><ArrowLeft />全部账单</a>}
      <span className="spacer" />
      {(dirty || offline) && <span className={'draft-status' + (cacheFailed || offline ? ' red' : '')} role="status">
        {cacheFailed ? '未缓存' : offline ? '同步中断' : '未保存'}
      </span>}
      {home && <Roster roster={home.members} saveRoster={saveRoster} />}
    </div></header>
    {failure ? <div className="empty"><CircleAlert />{failure}<a href="#/" className="btn" onClick={refresh}>返回首页</a></div>
      : !home || (id && !current) ? <div role="status" className="empty"><LoaderCircle className="spinner" />加载中…</div>
      : !current ? <Home data={home} refresh={refresh} notify={notify} saveRoster={saveRoster} active={activeJobs} />
      : settle ? <Settlement bill={current} onUpdated={refreshSettlement} />
      : <Editor key={editorKey} bill={current} importing={importing} jobId={jobId} recognizing={activeJobs.includes(id)} roster={home.members} busy={busy}
          save={save} notify={notify} saveRoster={saveRoster} navigate={navigate} entry={editing?.entry} changeEntry={changeEntry} />}
    {destination && <Modal title="有未保存的修改" close={stay}>
      <div className="dialog-body confirm">离开前是否保存对「{current?.project.title}」的修改？
        {leaveError && <p className="red" role="alert">{leaveError}</p>}
      </div>
      <footer className="actions" aria-busy={busy}>
        <button className="btn push red" disabled={busy} onClick={() => leave(false)}>丢弃</button>
        <button className="btn primary" disabled={busy} onClick={() => leave(true)}>{busy ? '保存中…' : '保存'}</button>
      </footer>
    </Modal>}
    {message && createPortal(<div role="alert" className="toast"><CircleAlert />{message}
      <button className="icon" title="关闭提示" onClick={() => setMessage('')}><X /></button></div>,
    document.querySelector('dialog[open]') || document.body)}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
