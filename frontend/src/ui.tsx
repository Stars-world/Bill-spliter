import { createContext, useContext, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { Plus, Settings, X } from 'lucide-react'
import type { Project, SaveRoster } from './model'
import { SelectableChips } from './SelectableChips'

export function selectNumericInput({ target }: FocusEvent<HTMLElement>) {
  if (target instanceof HTMLInputElement && target.hasAttribute('inputmode')) target.select()
}

export function NoteField({ value, change, multiline = false }: {
  value: string; change: (note: string) => void; multiline?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  if (!expanded) return <button type="button" className="link add-note" title={value || undefined}
    onClick={() => setExpanded(true)}>添加备注</button>
  const props = { autoFocus: true, 'aria-label': '备注', maxLength: 200, placeholder: '备注（可选）', value }
  return multiline ? <textarea {...props} rows={2} onChange={event => change(event.target.value)} />
    : <input {...props} onChange={event => change(event.target.value)} />
}

let openDialogs = 0
let previousOverflow = ''

export function Modal({ title, children, close, wide = false, frameless = false, hideHeader = false }: {
  title: string; children: ReactNode; close: () => void; wide?: boolean; frameless?: boolean; hideHeader?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const { style } = document.body
    if (!openDialogs) {
      previousOverflow = style.overflow
      style.overflow = 'hidden'
    }
    openDialogs++
    dialog.showModal()
    if (!dialog.closest('[data-guided]')) dialog.querySelector<HTMLInputElement>('input[data-initial]')?.focus()
    return () => {
      dialog.close()
      openDialogs--
      if (openDialogs) return
      style.overflow = previousOverflow
    }
  }, [])
  return <dialog ref={ref} aria-label={title} className={wide ? 'wide' : ''}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === ref.current) close() }}>
    {frameless ? children : <div className="dialog-inner">
      {!hideHeader && <header><h2>{title}</h2><button className="icon" title="关闭" onClick={close}><X /></button></header>}
      {children}
    </div>}
  </dialog>
}

export const PreviewOnly = createContext(false)

export function Actions({ close, ok = '确定', disabled, busy, danger, children }: {
  close: () => void; ok?: string; disabled?: boolean; busy?: boolean; danger?: boolean; children?: ReactNode
}) {
  const previewOnly = useContext(PreviewOnly)
  return <footer className="actions" aria-busy={busy}>{children}<span className="spacer" />
    <button className="btn" type="button" onClick={close}>取消</button>
    <button className={'btn ' + (danger ? 'danger' : 'primary')} type="submit" disabled={previewOnly || disabled || busy}
      title={previewOnly ? '教程预览，不保存修改' : undefined} aria-busy={busy && !disabled}>{ok}</button>
  </footer>
}

export function Confirm({ title, children, ok, close, confirm, danger = true }: {
  title: string; children?: ReactNode; ok: string; close: () => void; confirm: () => void; danger?: boolean
}) {
  return <Modal title={title} close={close} hideHeader={children == null}><form onSubmit={event => { event.preventDefault(); confirm() }}>
    {children == null ? <h2 className="confirm-question">{title}</h2> : <div className="dialog-body confirm">{children}</div>}
    <Actions close={close} ok={ok} danger={danger} />
  </form></Modal>
}

export function memberTone(name: string) {
  return [...name].reduce((tone, character) => (tone * 4 + character.codePointAt(0)!) % 6, 0)
}

const characters = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })

export function ShortName({ name, peers = [] }: { name: string; peers?: string[] }) {
  if (name.length <= 3) return name
  const letters = Array.from(characters.segment(name), part => part.segment)
  if (letters.length <= 3) return name
  const prefix = letters.slice(0, 3).join('')
  const similar = peers.filter(person => person.startsWith(prefix) && person.length > prefix.length)
  return <span className="short-name" title={name}>{prefix}..{similar.length > 1 && <sup>{similar.indexOf(name) + 1}</sup>}</span>
}

export function Avatar({ name }: { name: string }) {
  return <span aria-hidden className="avatar" data-tone={memberTone(name)}>{[...name][0]}</span>
}

export function Faces({ members, limit = 4 }: { members: string[]; limit?: number }) {
  return <span className="faces" title={members.join('、')}>
    {members.slice(0, limit).map(name => <Avatar key={name} name={name} />)}
    {members.length > limit && <span className="avatar">+{members.length - limit}</span>}
  </span>
}

const memberLimit = 32
const limitMessage = `最多可选 ${memberLimit} 名成员，请减少人数`

function memberNameTooLong(name: string) {
  let width = 0
  for (const character of name) {
    width += character.charCodeAt(0) < 128 ? 1 : 2
    if (width > 12) return true
  }
  return false
}

function useMemberDraft(selected: string[], existing: string[]) {
  const [text, setText] = useState('')
  const pending = text.split(/[,，、\r\n]+/).map(name => name.trim()).filter(Boolean)
  const members = [...new Set([...selected, ...pending])]
  const tooLong = pending.findIndex(name => memberNameTooLong(name) && !existing.includes(name))
  const position = pending.length > 1 ? `第 ${tooLong + 1} 个` : ''
  const error = tooLong >= 0 ? `${position}姓名最多 12 个字符，汉字占 2 个` : members.length > memberLimit ? limitMessage : ''
  return { text, setText, members, error, hasInput: pending.length > 0 }
}

export function MemberPick({ names, selected, change, draft, disabled = [], fixed = false }: {
  names: string[]; selected: string[]; change: (members: string[]) => void; draft: ReturnType<typeof useMemberDraft>
  disabled?: string[]; fixed?: boolean
}) {
  const { text, setText } = draft
  const [extra, setExtra] = useState<string[]>([])
  const [selectionError, setSelectionError] = useState('')
  const choices = fixed ? selected : [...new Set([...names, ...extra, ...selected])]
  function select(next: string[]) {
    if (next.length > memberLimit) return setSelectionError(limitMessage)
    setSelectionError('')
    change(next)
  }
  function add() {
    if (!draft.hasInput || draft.error) return
    if (!fixed) setExtra([...extra, ...draft.members.filter(name => !choices.includes(name))])
    select(draft.members)
    setText('')
  }
  return <div className="fields">
    <div className="flex">
      <span className="field-name">{fixed ? '常用成员' : '参与成员'} · {selected.length}</span>
      {!fixed && choices.length > 0 && <button className="link push" type="button"
        onClick={() => select(selected.length === choices.length
          ? selected.filter(name => disabled.includes(name)) : [...new Set([...selected, ...choices])])}>
        {selected.length === choices.length ? '取消全选' : '全选'}</button>}
    </div>
    {choices.length > 0 && <SelectableChips fixed={fixed}>{choices.map(name => {
      const active = selected.includes(name)
      return <button type="button" key={name} data-tone={memberTone(name)} className="chip" aria-label={name}
        disabled={disabled.includes(name)} aria-pressed={active}
        title={disabled.includes(name) ? '已有分配，请先移除该成员的分配' : fixed ? '移出常用成员：' + name : name}
        onClick={() => select(active ? selected.filter(person => person !== name) : [...selected, name])}>
        <ShortName name={name} peers={choices} />{fixed && <X />}
      </button>
    })}</SelectableChips>}
    <div className="flex">
      <input data-initial={fixed || undefined} placeholder="输入成员姓名" title="可粘贴多个姓名，用逗号、顿号或换行分隔" value={text}
        aria-invalid={!!draft.error} onChange={event => { setText(event.target.value); setSelectionError('') }}
        onPaste={event => {
          const pasted = event.clipboardData.getData('text')
          if (!/[\r\n]/.test(pasted)) return
          event.preventDefault()
          const { selectionStart, selectionEnd } = event.currentTarget
          setText(text.slice(0, selectionStart ?? text.length) + pasted.replace(/[\r\n]+/g, '、') + text.slice(selectionEnd ?? text.length))
          setSelectionError('')
        }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add() } }} />
      <button className="btn" type="button" onClick={add} disabled={!draft.hasInput || !!draft.error}><Plus />添加</button>
    </div>
    {(draft.error || selectionError) && <div role="alert" className="warning">{draft.error || selectionError}</div>}
  </div>
}

export function ProjectModal({ roster, project, close, submit, saveRoster }: {
  roster: string[]; project?: Project; close: () => void; submit: (value: Project) => Promise<boolean>; saveRoster: SaveRoster
}) {
  const [title, setTitle] = useState(project?.title || `${new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}账单`)
  const [members, setMembers] = useState(project?.members || [])
  const [remember, setRemember] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const names = [...roster, ...(project?.members || [])]
  const draft = useMemberDraft(members, names)
  const added = draft.members.filter(name => !roster.includes(name) && !project?.members.includes(name))
  const overflow = remember && roster.length + added.length > memberLimit
  const invalid = !title.trim() || !!draft.error || overflow
  const assigned = [...new Set(project?.items.flatMap(item => item.parts.flatMap(part => Object.keys(part.shares))) || [])]
  return <Modal title={project ? '账单设置' : '新建账单'} close={close}>
    <form onSubmit={async event => {
      event.preventDefault()
      if (invalid || submitting) return
      const unchanged = project && project.members.length === draft.members.length && project.members.every(name => draft.members.includes(name))
      if (unchanged && title.trim() === project.title) return close()
      setSubmitting(true)
      try {
        if (remember && added.length && !await saveRoster([...roster, ...added])) return
        if (await submit({ title: title.trim(), members: unchanged ? project.members : draft.members,
          receipts: project?.receipts || [], items: project?.items || [], settled: false })) close()
      } finally { setSubmitting(false) }
    }}>
      <div className="dialog-body">
        <label>账单名称<input data-initial required maxLength={48} placeholder="例如：周末聚餐" value={title} onFocus={event => event.target.select()}
          onChange={event => setTitle(event.target.value)} /></label>
        <MemberPick names={names} selected={members} change={setMembers} draft={draft} disabled={assigned} />
        {!!added.length && <label className="check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />将新增的 {added.length} 人保存为常用成员</label>}
        {overflow && <div className="warning" role="alert">常用成员不能超过 32 人</div>}
      </div>
      <Actions close={close} ok={project ? '保存' : '创建账单'} disabled={invalid} busy={submitting} />
    </form>
  </Modal>
}

export function Roster({ roster, saveRoster }: { roster: string[]; saveRoster: SaveRoster }) {
  const [busy, setBusy] = useState(false)
  const [members, setMembers] = useState<string[] | null>(null)
  const draft = useMemberDraft(members || [], roster)
  const close = () => { draft.setText(''); setMembers(null) }
  return <>
    <button className="roster" aria-label="设置" aria-haspopup="dialog" title="添加常用成员" onClick={() => setMembers(roster)}><Settings /></button>
    {members && <Modal title="添加常用成员" close={close}>
      <form onSubmit={async event => {
        event.preventDefault()
        if (draft.error || busy) return
        if (draft.members.length === roster.length && draft.members.every((name, index) => name === roster[index])) return close()
        setBusy(true)
        if (await saveRoster(draft.members)) close()
        setBusy(false)
      }}>
        <div className="dialog-body"><MemberPick names={[]} selected={members} change={setMembers} draft={draft} fixed /></div>
        <Actions close={close} ok="保存" disabled={!!draft.error} busy={busy} />
      </form>
    </Modal>}
  </>
}
