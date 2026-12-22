import { useLayoutEffect, useRef, useState } from 'react'
import { api, type Bill, type Item, type Notify, type Project } from './model'
import { changeProject, sameProject, type Editing } from './billDraft'
import { calculate } from './calculate'

type Snapshot = {
  version: number; revision: string; clock: number; fresh: boolean; project: Project; saved?: Project; updated?: string
}
type RowEdit = { before?: Item; after?: Item; previous?: string }
type Edit = {
  stamp: number; title?: string; receipts?: string[]; members?: string[]; rows: RowEdit[]
  previous_receipts?: string[]; previous_members?: string[]
}
type Session = {
  change: (before: Project, after: Project) => void
  commit: (project: Project) => Promise<Bill>
  leave: () => void
}

function difference(before: Project, after: Project, stamp: number): Edit {
  const edit: Edit = { stamp, rows: [] }
  if (before.title !== after.title) edit.title = after.title
  for (const key of ['receipts', 'members'] as const) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      edit[key] = after[key]
      edit[`previous_${key}`] = before[key]
    }
  }
  const original = new Map(before.items.map(item => [item.uid, item]))
  after.items.forEach((item, index) => {
    const old = original.get(item.uid)
    if (old !== item && JSON.stringify(old) !== JSON.stringify(item)) {
      edit.rows.push({ before: old, after: item, previous: after.items[index - 1]?.uid })
    }
    original.delete(item.uid)
  })
  for (const item of original.values()) edit.rows.push({ before: item })
  return edit
}

export function useBillSync(id: string | undefined, key: number, editing: Editing | undefined,
  receive: (state: Editing) => void, notify: Notify) {
  const session = useRef<Session | undefined>(undefined)
  const [offline, setOffline] = useState(false)
  const latest = useRef(editing)
  const onReceive = useRef(receive)
  useLayoutEffect(() => { latest.current = editing; onReceive.current = receive })
  useLayoutEffect(() => {
    setOffline(false)
    if (!id || !editing) return
    const client = crypto.getRandomValues(new Uint32Array(4)).join('-')
    const path = 'projects/' + id + '/draft'
    const query = '?client=' + client
    let revision = ''
    let stopped = false
    let offset = Date.now() * 1000 - Math.round(performance.now() * 1000)
    let last = 0
    let synchronized = false
    let failed = false
    let rejected = ''
    let poll: AbortController | undefined
    let saving = false
    let first = true
    const queue: Edit[] = []
    const delay = (duration: number) => new Promise(resolve => window.setTimeout(resolve, duration))
    function timestamp() {
      last = Math.max(last + 1, Math.round(performance.now() * 1000 + offset))
      return last
    }
    function stop() {
      if (stopped) return
      stopped = true
      poll?.abort()
      void fetch('/api/' + path + query, { method: 'DELETE', headers: { 'X-Split-Bill': '1' }, keepalive: true }).catch(() => {})
    }
    function apply(snapshot: Snapshot) {
      const state = latest.current!
      let saved = state.saved
      if (snapshot.saved && snapshot.updated) {
        saved = { id: saved.id, version: snapshot.version, updated: snapshot.updated,
          project: snapshot.saved, result: calculate(snapshot.saved) }
      }
      if (state.saved === saved && sameProject(state.bill.project, snapshot.project)) return
      const next = changeProject({ ...state, saved }, snapshot.project)
      latest.current = next
      onReceive.current(next)
    }
    async function run() {
      while (!stopped) {
        if (saving && synchronized && !queue.length) { await delay(50); continue }
        try {
          const joining = !revision
          if (!joining && queue.length) await delay(45)
          if (stopped) break
          const batch = joining ? [] : queue.slice(0, queue[0]?.rows.length > 10 ? 1 : 40)
          const watching = !joining && !batch.length
          const controller = new AbortController()
          poll = watching ? controller : undefined
          const version = latest.current!.saved.version
          const url = path + query + '&version=' + version + '&since=' + revision
          const start = performance.now()
          const timer = window.setTimeout(() => controller.abort('timeout'), watching ? 18000 : 10000)
          let snapshot: Snapshot | { unchanged: true }
          try {
            snapshot = await api(url, batch.length ? 'PUT' : 'GET', batch.length ? batch : undefined, controller.signal)
          } finally { window.clearTimeout(timer); poll = undefined }
          if (stopped) break
          failed = false
          setOffline(false)
          if ('unchanged' in snapshot) continue
          if (joining) {
            const previousOffset = offset
            offset = snapshot.clock - Math.round((start + performance.now()) * 500)
            if (!synchronized) {
              for (const edit of queue) edit.stamp += offset - previousOffset
              last = 0
            }
            const source = first ? editing! : latest.current!
            if (!rejected && snapshot.fresh && snapshot.version === source.saved.version && !sameProject(source.saved.project, source.bill.project)) {
              if (!first) queue.length = 0
              queue.unshift(difference(source.saved.project, source.bill.project, 0))
            }
            first = false
            synchronized = true
          }
          revision = snapshot.revision
          queue.splice(0, batch.length)
          const deferUntil = performance.now() + 9000
          while (!stopped && !queue.length && !saving && document.querySelector('.editor dialog[open]:not([aria-label="分配汇总"])')) {
            if (performance.now() > deferUntil) { revision = ''; break }
            await delay(100)
          }
          if (!revision) continue
          if (!stopped && !queue.length && !saving) apply(snapshot)
        } catch (error) {
          if (stopped) return
          if ((error as Error).name === 'AbortError') continue
          const status = (error as { status?: number }).status
          if (status === 404) {
            notify('账单已删除，本机草稿无法同步')
            failed = true; setOffline(true); stop(); return
          }
          if (status === 409) { revision = ''; continue }
          if (status === 422 || status === 413) {
            rejected = (error as Error).message
            notify(rejected)
            queue.length = 0
            first = false
            synchronized = true
            revision = ''
            continue
          }
          failed = true
          setOffline(true)
          await delay(1500)
        }
      }
    }
    session.current = {
      change(before, after) {
        rejected = ''
        queue.push(difference(before, after, timestamp()))
        poll?.abort()
      },
      async commit(project) {
        const original = latest.current!.bill.project
        const entry = project === original ? undefined : difference(original, project, timestamp())
        saving = true
        poll?.abort()
        try {
          const end = performance.now() + 12000
          while (!synchronized || queue.length) {
            if (failed || stopped || performance.now() > end) throw new Error('暂时无法同步，请检查网络，本机草稿已保留')
            await delay(35)
          }
          if (rejected) throw new Error(rejected)
          if (stopped) throw new Error('无法连接共享草稿')
          return await api<Bill>(path + '/save' + query, 'POST', entry ?? null)
        } finally { saving = false; revision = '' }
      },
      leave: stop,
    }
    void run()
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      session.current = undefined
      stop()
    }
  }, [id, key])
  return { session, offline }
}
