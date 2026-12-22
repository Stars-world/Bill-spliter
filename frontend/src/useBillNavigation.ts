import { useLayoutEffect, useRef, useState } from 'react'

type Destination = { hash: string; distance?: number }

export function returnFromImport(id: string, toList = false) {
  const { billIndex, editorIndex } = history.state ?? {}
  if (!toList && editorIndex != null && billIndex > editorIndex) {
    history.go(editorIndex - billIndex)
    return
  }
  const hash = '#/' + id + (toList ? '/import' : '')
  history.replaceState({ billIndex }, '', hash)
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
}

export function useBillNavigation(dirty: boolean, busy: boolean) {
  const [route, setRoute] = useState(location.hash)
  const [destination, setDestination] = useState<Destination>()
  const index = useRef<number>(history.state?.billIndex ?? 0)
  const restoring = useRef(false)
  const approved = useRef(false)
  const editorIndex = useRef<number | undefined>(history.state?.editorIndex)
  const guarded = dirty || /^#\/?tutorial(?:\/|$)/.test(route)

  useLayoutEffect(() => {
    if (history.state?.billIndex == null) history.replaceState({ billIndex: index.current }, '')
    if (guarded && !index.current) {
      history.replaceState({ billIndex: 0 }, '', '#/')
      history.pushState({ billIndex: ++index.current }, '', route)
    }
    const scrollMode = history.scrollRestoration
    if (guarded) history.scrollRestoration = 'manual'
    function change() {
      const hash = location.hash
      const next = history.state?.billIndex ?? index.current + 1
      if (history.state?.billIndex == null) {
        const editor = hash.split('/import')[0]
        const origin = hash === editor ? undefined : route === editor ? index.current : editorIndex.current
        history.replaceState({ billIndex: next, editorIndex: origin }, '')
      }
      if (restoring.current) {
        if (hash === route) restoring.current = false
        return
      }
      if (hash === route) {
        index.current = next
        return
      }
      if (!approved.current && (guarded || busy)) {
        if (!busy) setDestination({ hash, distance: next - index.current })
        restoring.current = true
        history.go(index.current - next)
        return
      }
      approved.current = false
      index.current = next
      editorIndex.current = history.state?.editorIndex
      setRoute(hash)
    }
    window.addEventListener('popstate', change)
    window.addEventListener('hashchange', change)
    return () => {
      window.removeEventListener('popstate', change)
      window.removeEventListener('hashchange', change)
      history.scrollRestoration = scrollMode
    }
  }, [guarded, busy, route])

  function navigate(path: string) {
    if (busy) return
    const hash = '#/' + path
    if (guarded) setDestination({ hash })
    else location.hash = hash
  }
  function replace(path: string) {
    const hash = '#/' + path
    history.replaceState({ billIndex: index.current }, '', hash)
    setRoute(hash)
  }
  function proceed() {
    if (!destination) return
    setDestination(undefined)
    approved.current = true
    if (destination.distance) history.go(destination.distance)
    else location.hash = destination.hash
  }
  return { route, navigate, destination, proceed, replace, cancel: () => setDestination(undefined) }
}
