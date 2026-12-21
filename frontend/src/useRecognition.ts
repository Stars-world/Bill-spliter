import { useEffect, useRef, useState } from 'react'
import { api } from './model'
import { blankResult, isActive, jobPath, saveReview, startJob, type Job, type JobDetail, type ReviewChanges, type ReadyRow, type ReviewRow } from './recognition'

type Update = {
  status: 'waiting' | 'streaming'; offset: number
  rows: (['items', ReadyRow] | ['uncertain', ReviewRow])[]
}

function progress(current: JobDetail, update: Update): JobDetail {
  const { items, uncertain } = update.offset ? current.result : blankResult()
  const result = { items: [...items], uncertain: [...uncertain], skipped: [] }
  for (const [group, row] of update.rows) {
    if (group === 'items') result.items.push(row)
    else result.uncertain.push(row)
  }
  return { ...current, result, status: update.status, count: result.items.length, pending: result.uncertain.length,
    total: result.items.reduce((sum, row) => sum + row.item.amount, 0) }
}

export function useRecognition(bill: string, jobId?: string) {
  const [history, setHistory] = useState<Job[]>([])
  const [selected, setSelected] = useState<JobDetail>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [reconnecting, setReconnecting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [starting, setStarting] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [retries, setRetries] = useState(0)
  const lock = useRef(false)
  const running = selected && selected.id === jobId && isActive(selected) ? selected.id : ''
  const active = history.find(isActive)
  const path = jobPath(bill)

  useEffect(() => {
    const request = new AbortController()
    setLoading(true); setError(''); setReviewError(''); setReconnecting(false); setSelected(undefined)
    let timer: number | undefined
    async function load() {
      try {
        if (jobId) {
          const detail = await api<JobDetail>(path + '/' + encodeURIComponent(jobId), 'GET', undefined, request.signal)
          if (!request.signal.aborted) setSelected(detail)
        } else {
          const { jobs } = await api<{ jobs: Job[] }>(path, 'GET', undefined, request.signal)
          if (request.signal.aborted) return
          setHistory(jobs); setError('')
          if (jobs.some(isActive)) timer = window.setTimeout(load, 2000)
        }
      } catch (error) {
        if (request.signal.aborted) return
        setError((error as Error).message)
        if (timer !== undefined) timer = window.setTimeout(load, 3000)
      } finally {
        if (!request.signal.aborted) setLoading(false)
      }
    }
    load()
    return () => { request.abort(); window.clearTimeout(timer) }
  }, [path, refresh, jobId])

  useEffect(() => {
    if (!running) return
    const request = new AbortController()
    const url = `${path}/${running}`
    const stream = new EventSource(`/api/${url}/events`)
    let timer: number | undefined
    let received = 0
    stream.onopen = () => { received = 0 }
    stream.onmessage = event => {
      if (request.signal.aborted || stream.readyState === EventSource.CLOSED) return
      let update: Update
      try {
        update = JSON.parse(event.data) as Update
        if ((update.status !== 'waiting' && update.status !== 'streaming') || !Array.isArray(update.rows)
          || (update.offset !== 0 && update.offset !== received)
          || update.rows.some(([group, row], index) => row.seq !== update.offset + index + 1 || typeof row.certain !== 'boolean'
            || (group === 'items' ? !row.item : group !== 'uncertain'))) {
          return finish()
        }
      } catch { return finish() }
      received = update.offset + update.rows.length
      setReconnecting(false)
      setSelected(current => current?.id === running ? progress(current, update) : current)
    }
    async function finish() {
      if (request.signal.aborted) return
      stream.close()
      try {
        const detail = await api<JobDetail>(url, 'GET', undefined, request.signal)
        if (request.signal.aborted) return
        if (isActive(detail)) {
          setReconnecting(true)
          timer = window.setTimeout(() => setRetries(current => current + 1), 1000)
          return
        }
        setSelected(current => current?.id === running ? detail : current)
        setReconnecting(false)
      } catch {
        if (request.signal.aborted) return
        setReconnecting(true)
        timer = window.setTimeout(finish, 2000)
      }
    }
    stream.addEventListener('finished', finish)
    stream.onerror = () => {
      if (request.signal.aborted) return
      setReconnecting(true)
      if (stream.readyState === EventSource.CLOSED) finish()
    }
    return () => { request.abort(); stream.close(); window.clearTimeout(timer) }
  }, [running, path, retries])

  async function start(files: File[]) {
    if (!files.length || lock.current || running) return
    lock.current = true
    setStarting(true); setError(''); setReviewError('')
    try {
      const job = await startJob(bill, files)
      return job.id
    } catch (error) {
      setError((error as Error).message)
    } finally { lock.current = false; setStarting(false) }
  }

  async function change(result: ReviewChanges) {
    if (!selected || selected.status !== 'completed' || lock.current) return false
    lock.current = true
    setSaving(true); setError(''); setReviewError('')
    try {
      const saved = await saveReview(bill, selected, result)
      const detail = { ...selected, ...saved, count: saved.result.items.length, pending: saved.result.uncertain.length,
        total: saved.result.items.reduce((sum, row) => sum + row.item.amount, 0) }
      setSelected(detail)
      return true
    } catch (error) { setReviewError((error as Error).message); return false }
    finally { lock.current = false; setSaving(false) }
  }
  return { history, active, selected, error, reviewError, running: jobId ? !!running : !!active, loading, saving, starting, reconnecting,
    start, change, reload: () => setRefresh(current => current + 1) }
}
