import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, CircleAlert, FolderOpen, LoaderCircle, Plane, Plus, Soup, TentTree, Trash2, X } from 'lucide-react'
import { api, go, yuan, type Bill, type HomeData, type Notify, type Project, type SaveRoster, type Summary } from './model'
import { Confirm, Faces, ProjectModal, Roster } from './ui'
import { Editor } from './Editor'
import { Settlement } from './Settlement'
import './style.css'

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
      {!data.projects.length && <div className="empty"><img src="/ledger.svg" alt="" />还没有账单</div>}
    </section>
    {dialog === 'create' && <ProjectModal roster={data.members} submit={create} saveRoster={saveRoster} close={close} />}
    {dialog && dialog !== 'create' && <Confirm close={close} ok="确认删除" confirm={remove} title="删除账单">
      确定永久删除「{dialog.title}」及其中的所有条目吗？
    </Confirm>}
  </main>
}

function App() {
  const [route, setRoute] = useState(location.hash)
  const [home, setHome] = useState<HomeData>()
  const [bill, setBill] = useState<Bill>()
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [activeJobs, setActiveJobs] = useState<string[]>([])
  const saving = useRef(false)
  const timer = useRef<number>(0)
  const notify = useCallback((text: string) => {
    setMessage(text || '操作失败，请重试')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 5500)
  }, [])
  const [id, section, jobId] = route.replace(/^#\/?/, '').split('/')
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
    document.addEventListener('pointerdown', pointer, true)
    document.addEventListener('keydown', keyboard, true)
    document.addEventListener('gesturestart', preventZoom, { passive: false })
    document.addEventListener('wheel', wheel, { passive: false })
    return () => {
      document.removeEventListener('pointerdown', pointer, true)
      document.removeEventListener('keydown', keyboard, true)
      document.removeEventListener('gesturestart', preventZoom)
      document.removeEventListener('wheel', wheel)
    }
  }, [])
  useEffect(() => {
    const change = () => {
      if (busy || saving.current || location.hash === route) return
      setRoute(location.hash); setMessage('')
    }
    change()
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [busy, route])
  useLayoutEffect(() => { if (id) window.scrollTo(0, 0) }, [id, section, jobId])
  useEffect(() => {
    let active = true
    setFailure('')
    Promise.all([api<HomeData>('home'), id ? api<Bill>(`projects/${id}`) : undefined])
      .then(([data, selected]) => {
        if (!active) return
        setHome(data); setBill(selected)
      })
      .catch(error => { if (active) setFailure(error.message) })
    return () => { active = false }
  }, [id, revision])
  const current = bill?.id === id ? bill : undefined
  const settle = section === 'settlement' && current && !current.result.pending && current.project.items.length > 0
  const importing = section === 'import'
  useEffect(() => {
    if (importing) return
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
    document.title = current ? [current.project.title, subpage, '爱拼拼'].filter(Boolean).join(' · ') : '爱拼拼 · 全部账单'
  }, [current, settle, importing, jobId])
  const saveRoster: SaveRoster = async members => {
    if (!home) return false
    try {
      const updated = await api<Pick<HomeData, 'members' | 'version'>>(`members?version=${home.version}`, 'PUT', { members })
      setHome(data => data && { ...data, ...updated })
      return true
    } catch (error) { notify((error as Error).message); return false }
  }
  const save = async (project: Project) => {
    if (!current || saving.current) return false
    saving.current = true; setBusy(true)
    try {
      const next = { ...project, settled: false }
      const saved = await api<Bill>(`projects/${id}?version=${current.version}`, 'PUT', next)
      setBill(saved)
      return true
    } catch (error) { notify((error as Error).message); return false }
    finally { saving.current = false; setBusy(false) }
  }
  return <>
    <header className="top"><div className="wrap">
      <a className="brand" href="#/"><img alt="爱拼拼" src="/brand.svg" width="1668" height="486" /></a>
      {current && !section && <a className="back" href="#/"><ArrowLeft />全部账单</a>}
      <span className="spacer" />
      {home && <Roster roster={home.members} saveRoster={saveRoster} />}
    </div></header>
    {failure ? <div className="empty"><CircleAlert />{failure}<a href="#/" className="btn" onClick={refresh}>返回首页</a></div>
      : !home || (id && !current) ? <div role="status" className="empty"><LoaderCircle className="spinner" />加载中…</div>
      : !current ? <Home data={home} refresh={refresh} notify={notify} saveRoster={saveRoster} active={activeJobs} />
      : settle ? <Settlement bill={current} notify={notify} />
      : <Editor key={id} bill={current} importing={importing} jobId={jobId} recognizing={activeJobs.includes(id)} roster={home.members} busy={busy} save={save} notify={notify} saveRoster={saveRoster} />}
    {message && createPortal(<div role="alert" className="toast"><CircleAlert />{message}
      <button className="icon" title="关闭提示" onClick={() => setMessage('')}><X /></button></div>,
    document.querySelector('dialog[open]') || document.body)}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
