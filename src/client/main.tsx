import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { createRoot } from 'react-dom/client'
import type {
  Category,
  Effort,
  FinanceCategory,
  FinanceCurrency,
  FinanceSummary,
  FxRates,
  Priority,
  Recurrence,
  Session,
  Task,
  TaskKind,
  Transaction,
  Wallet,
} from '../shared/types'
import { FINANCE_CATEGORIES, FINANCE_CURRENCIES } from '../shared/types'
import {
  LOCALE,
  STR,
  WEEKDAYS,
  daysWord,
  detectLang,
  fmtDate,
  greeting,
  saveLang,
  tasksWord,
  type Lang,
} from './lang'
import { filterTasks, type ChipFilter } from './filterTasks'
import { convertAmount, convertTransaction, groupByCategory, groupByMonth, lastMonths, mergeSummaries, round2 } from './finance'
import { parseInitialTab } from './pwa'
import {
  applyServiceWorkerUpdate,
  cleanTabParam,
  getPushSubscription,
  isStandalone,
  pushSupported,
  registerServiceWorker,
  subscribeOnline,
  subscribePush,
  unsubscribePush,
  type InstallPromptEvent,
  type PushState,
} from './pwaRuntime'
import './style.css'

/* ---------- helpers ---------- */

const UNDO_WINDOW_MS = 5000
const PENDING_DELETES_KEY = 'tasker-pending-deletes'

class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const lang = detectLang()
  const s = STR[lang]
  const headers = new Headers(init?.headers)
  if (!headers.has('Accept-Language')) headers.set('Accept-Language', lang)
  const response = await fetch(url, { ...init, headers })
  const body = (await response.json().catch(() => {
    throw new Error(s.connError)
  })) as T & { error?: string }
  if (!response.ok)
    throw new RequestError(response.status, body.error || s.reqFailed)
  return body
}

// Root ids of deletes confirmed before a reload inside the undo window:
// their DELETE never went out, so it is flushed on the next startup.
function loadPendingDeleteIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(PENDING_DELETES_KEY) ?? '[]',
    )
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : []
  } catch {
    return []
  }
}
function storePendingDeleteIds(ids: string[]) {
  try {
    if (ids.length === 0) localStorage.removeItem(PENDING_DELETES_KEY)
    else localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify(ids))
  } catch {
    /* ignore */
  }
}

const pad2 = (n: number) => `${n}`.padStart(2, '0')

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}
const todayStr = () => dayKey(new Date())
const keyOfTs = (ts: number) => dayKey(new Date(ts))

function isOverdue(t: Task, today: string): boolean {
  return !t.completed && !!t.dueDate && t.dueDate < today
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Tiny markdown preview: **bold**, *italic*, `code`, `# head`, `- list`. */
function renderNotes(src: string): { __html: string } {
  const lines = src.split('\n').map((raw) => {
    let line = escapeHtml(raw)
    line = line
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\W)\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    if (/^#{1,3}\s/.test(raw)) return `<div class="md-h">${line.replace(/^#{1,3}\s/, '')}</div>`
    if (/^\s*-\s+/.test(raw)) return `<div class="md-li">• ${line.replace(/^\s*-\s+/, '')}</div>`
    return line === '' ? '<br/>' : `<div>${line}</div>`
  })
  return { __html: lines.join('') }
}

type Tab = 'home' | 'tasks' | 'planner' | 'finance' | 'settings'
type Theme = 'system' | 'light' | 'glass'

const EFFORT_BARS: Record<Effort, number> = {
  none: 0,
  trivial: 1,
  easy: 2,
  medium: 3,
  hard: 3,
  intense: 3,
}

function Bars({ n, small }: { n: number; small?: boolean }) {
  return (
    <span className={`battery${small ? ' sm' : ''}`} aria-hidden="true">
      {[0, 1, 2].map((b) => (
        <span key={b} className={b < n ? 'on' : ''} />
      ))}
    </span>
  )
}

/* ---------- templates (localStorage) ---------- */

type Template = {
  id: string
  name: string
  kind: TaskKind
  description: string
  priority: Priority
  effort: Effort
  category: Category
  tags: string[]
  notes: string
  recurrence: Recurrence
  reminderTime: string
  timeStart: string
  timeEnd: string
}

function loadTemplates(): Template[] {
  try {
    const raw = localStorage.getItem('tasker-templates')
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Template[]) : []
  } catch {
    return []
  }
}

/* ---------- create / edit form ---------- */

type FormState = {
  title: string
  description: string
  kind: TaskKind
  category: Category
  tagInput: string
  tags: string[]
  subInput: string
  subs: string[]
  priority: Priority
  recurrence: Recurrence
  dueDate: string
  dueTime: string
  reminderOn: boolean
  reminderTime: string
  timeStart: string
  timeEnd: string
  effort: Effort
  notes: string
  notesPreview: boolean
}

function emptyForm(kind: TaskKind, fixedDate?: string): FormState {
  return {
    title: '',
    description: '',
    kind,
    category: '',
    tagInput: '',
    tags: [],
    subInput: '',
    subs: [],
    priority: 'none',
    recurrence: 'none',
    dueDate: fixedDate ?? '',
    dueTime: '',
    reminderOn: false,
    reminderTime: '',
    timeStart: '',
    timeEnd: '',
    effort: 'none',
    notes: '',
    notesPreview: false,
  }
}

function TaskForm({
  initialKind,
  fixedDate,
  onSaved,
  onAddSub,
  disabled,
  onSaveTemplate,
  lang,
  titleRef,
  notify,
  initialForm,
  initialTmplName,
  editingTplId,
  templateMode,
  onDraftConsumed,
  onTemplateSaved,
}: {
  initialKind: TaskKind
  fixedDate?: string
  onSaved: (t: Task) => void
  onAddSub: (parent: Task, title: string) => Promise<void>
  disabled: boolean
  onSaveTemplate: (t: Template) => void
  lang: Lang
  titleRef?: RefObject<HTMLInputElement | null>
  notify?: (text: string) => void
  initialForm?: FormState | null
  initialTmplName?: string | null
  editingTplId?: string | null
  templateMode?: boolean
  onDraftConsumed?: () => void
  onTemplateSaved?: () => void
}) {
  const s = STR[lang]
  const [form, setForm] = useState<FormState>(() =>
    emptyForm(initialKind, fixedDate),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tmplName, setTmplName] = useState('')
  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }))
  // In Planner the form always targets the selected day: switching dates
  // moves the form along, otherwise new items silently land on a stale date.
  // Title and other fields are preserved; only the date follows the calendar.
  useEffect(() => {
    if (fixedDate !== undefined)
      setForm((f) => (f.dueDate === fixedDate ? f : { ...f, dueDate: fixedDate }))
  }, [fixedDate])

  const consumedRef = useRef(false)
  // A template picked on the Home tab arrives as a one-shot draft: it is
  // applied on mount and then cleared so it never leaks into later forms.
  useEffect(() => {
    if (!consumedRef.current && (initialForm || initialTmplName)) {
      consumedRef.current = true
      if (initialForm)
        setForm({ ...initialForm, dueDate: fixedDate ?? initialForm.dueDate })
      if (initialTmplName) setTmplName(initialTmplName)
      onDraftConsumed?.()
    }
  }, [])

  function saveTemplateMode() {
    const name = tmplName.trim()
    if (!name || busy) return
    onSaveTemplate({
      id: editingTplId ?? crypto.randomUUID(),
      name: name.slice(0, 60),
      kind: form.kind,
      description: form.description,
      priority: form.priority,
      effort: form.effort,
      category: form.category,
      tags: form.tags,
      notes: form.notes,
      recurrence: form.recurrence,
      reminderTime: form.reminderTime,
      timeStart: form.timeStart,
      timeEnd: form.timeEnd,
    })
    setTmplName('')
    onTemplateSaved?.()
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (templateMode) return
    if (!form.title.trim() || busy) return
    if (timeBlockBad) {
      setError(s.timeOrderBad)
      return
    }
    setBusy(true)
    setError('')
    try {
      const { task } = await request<{ task: Task }>('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: form.title.trim(),
          description: form.description.trim(),
          kind: form.kind,
          category: form.category,
          tags: form.tags,
          priority: form.priority,
          effort: form.effort,
          recurrence: form.recurrence,
          dueDate: form.dueDate || null,
          dueTime: form.dueTime || null,
          reminderTime: !reminderPast && form.reminderOn && form.reminderTime ? form.reminderTime : null,
          timeStart: form.timeStart || null,
          timeEnd: form.timeEnd || null,
          notes: form.notes.trim(),
          important: form.priority === 'high',
        }),
      })
      onSaved(task)
      for (const sub of form.subs) {
        await onAddSub(task, sub)
      }
      notify?.(s.toastCreated)
      set({ ...emptyForm(form.kind, fixedDate) })
    } catch (err) {
      setError(err instanceof Error ? err.message : s.reqFailed)
    } finally {
      setBusy(false)
    }
  }

  const timeBlockBad = Boolean(
    form.timeStart && form.timeEnd && form.timeEnd < form.timeStart,
  )
  // A reminder cannot point at the past: same-day times at or before now
  // count as past, and any earlier date does too.
  const nowHM = (() => {
    const n = new Date()
    return `${pad2(n.getHours())}:${pad2(n.getMinutes())}`
  })()
  const reminderPast = Boolean(
    form.dueDate &&
    (form.dueDate < todayStr() ||
      (form.dueDate === todayStr() && form.dueTime && form.dueTime <= nowHM)),
  )

  const off = disabled || busy
  return (
    <form className="card form" onSubmit={submit}>
      <h3 className="form-sec">{templateMode ? `▦ ${s.fTmpl}` : s.secWhat}</h3>
      {templateMode ? (
        <div className="form-row">
          <input
            ref={titleRef}
            aria-label={s.tmplL}
            placeholder={s.tmplNamePh}
            value={tmplName}
            maxLength={60}
            disabled={off}
            onChange={(e) => setTmplName(e.target.value)}
          />
        </div>
      ) : (
        <div className="form-row">
          <input
            ref={titleRef}
            aria-label={s.taskTitleAria}
            placeholder={s.titlePh}
            value={form.title}
            maxLength={200}
            disabled={off}
            onChange={(e) => set({ title: e.target.value })}
          />
        </div>
      )}
      <div className="form-row">
        <textarea
          aria-label={s.detailsPh}
          placeholder={s.detailsPh}
          value={form.description}
          maxLength={2000}
          disabled={off}
          onChange={(e) => set({ description: e.target.value })}
        />
      </div>

      <h3 className="form-sec">{s.secOrg}</h3>
      <div className="choice-row" role="group" aria-label={s.typeL}>
        {(Object.keys(s.kind) as TaskKind[]).map((k) => (
          <button
            key={k}
            type="button"
            className={`choice${form.kind === k ? ' active' : ''}`}
            disabled={off}
            onClick={() => set({ kind: k })}
          >
            {s.kind[k]}
          </button>
        ))}
      </div>
      <div className="choice-row" role="group" aria-label={s.catAria}>
        {(['', 'work', 'personal', 'shopping'] as Category[]).map((c) => (
          <button
            key={c || 'none'}
            type="button"
            className={`choice${form.category === c ? ' active' : ''}`}
            disabled={off}
            onClick={() => set({ category: c })}
          >
            {c === '' ? '—' : s.cat[c as Exclude<Category, ''>]}
          </button>
        ))}
      </div>
      <div className="inline-add">
        <input
          aria-label={s.tagAria}
          placeholder={s.tagPh}
          value={form.tagInput}
          maxLength={30}
          disabled={off}
          onChange={(e) => set({ tagInput: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              const v = form.tagInput.trim()
              if (v && form.tags.length < 10 && !form.tags.includes(v))
                set({ tags: [...form.tags, v], tagInput: '' })
            }
          }}
        />
        <button
          type="button"
          className="quiet"
          disabled={off || !form.tagInput.trim()}
          onClick={() => {
            const v = form.tagInput.trim()
            if (v && form.tags.length < 10 && !form.tags.includes(v))
              set({ tags: [...form.tags, v], tagInput: '' })
          }}
        >
          +
        </button>
      </div>
      {form.tags.length > 0 && (
        <div className="tags">
          {form.tags.map((t) => (
            <span key={t} className="tag">
              #{t}
              <button type="button" aria-label={`#${t}`} onClick={() => set({ tags: form.tags.filter((x) => x !== t) })}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <h3 className="form-sec">{s.secSubs}</h3>
      <div className="inline-add">
        <input
          aria-label={s.subAria}
          placeholder={s.subPh}
          value={form.subInput}
          maxLength={200}
          disabled={off}
          onChange={(e) => set({ subInput: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              const v = form.subInput.trim()
              if (v) set({ subs: [...form.subs, v], subInput: '' })
            }
          }}
        />
        <button
          type="button"
          className="quiet"
          disabled={off || !form.subInput.trim()}
          onClick={() => {
            const v = form.subInput.trim()
            if (v) set({ subs: [...form.subs, v], subInput: '' })
          }}
        >
          +
        </button>
      </div>
      {form.subs.length > 0 && (
        <ul className="draft-subs">
          {form.subs.map((sub, i) => (
            <li key={i}>
              <span>{sub}</span>
              <button type="button" className="quiet small danger" onClick={() => set({ subs: form.subs.filter((_, j) => j !== i) })}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <h3 className="form-sec">{s.secPrio}</h3>
      <div className="prio-grid" role="group" aria-label={s.prioAria}>
        {(Object.keys(s.prio) as Priority[]).map((p) => (
          <button
            key={p}
            type="button"
            className={`prio prio-${p}${form.priority === p ? ' active' : ''}`}
            disabled={off}
            onClick={() => set({ priority: p })}
          >
            {p !== 'none' && <span className="prio-dot" />}
            {s.prio[p]}
          </button>
        ))}
      </div>

      <h3 className="form-sec">{s.secRecur}</h3>
      <div className="recur-grid" role="group" aria-label={s.recurAria}>
        {(Object.keys(s.recur) as Recurrence[]).map((r) => (
          <button
            key={r}
            type="button"
            className={`choice${form.recurrence === r ? ' active' : ''}`}
            disabled={off}
            onClick={() => set({ recurrence: r })}
          >
            {s.recur[r]}
          </button>
        ))}
      </div>

      <h3 className="form-sec">{s.secDate}</h3>
      <div className="form-grid">
        <label>
          {s.dueDateL}
          <input
            type="date"
            value={form.dueDate}
            disabled={off}
            onChange={(e) => set({ dueDate: e.target.value })}
          />
        </label>
        <label>
          {s.dueTimeL}
          <input
            type="time"
            value={form.dueTime}
            disabled={off}
            onChange={(e) => set({ dueTime: e.target.value })}
          />
        </label>
      </div>
      <div className="reminder-row">
        <label className="switch">
          <input
            type="checkbox"
            checked={form.reminderOn}
            disabled={off || !form.dueDate || reminderPast}
            onChange={(e) => set({ reminderOn: e.target.checked })}
          />
          <span className="track" aria-hidden="true" />
          {s.remind}
        </label>
        {form.reminderOn && (
          <input
            type="time"
            aria-label={s.reminderAria}
            value={form.reminderTime}
            disabled={off}
            onChange={(e) => set({ reminderTime: e.target.value })}
          />
        )}
      </div>
      {!form.dueDate && (
        <p className="hint warn">{s.needDate}</p>
      )}
      {reminderPast && (
        <p className="hint warn">{s.remindPast}</p>
      )}
      <p className="hint">{s.noPush}</p>

      <h3 className="form-sec">{s.secBlock} <span className="sec-opt">{s.opt}</span></h3>
      <div className="timeblock">
        <label>
          {s.startL}
          <input
            type="time"
            value={form.timeStart}
            disabled={off}
            onChange={(e) => set({ timeStart: e.target.value })}
          />
        </label>
        <span aria-hidden="true">→</span>
        <label>
          {s.endL}
          <input
            type="time"
            value={form.timeEnd}
            min={form.timeStart || undefined}
            disabled={off}
            onChange={(e) => set({ timeEnd: e.target.value })}
          />
        </label>
      </div>
      {timeBlockBad && (
        <p role="alert" className="error">{s.timeOrderBad}</p>
      )}

      <h3 className="form-sec">{s.secEffort}</h3>
      <p className="hint">{s.effortHint}</p>
      <div className="effort-grid" role="group" aria-label={s.effortAria}>
        {(Object.keys(s.effort) as Effort[]).map((ef) => (
          <button
            key={ef}
            type="button"
            className={`effort${form.effort === ef ? ' active' : ''}`}
            disabled={off}
            onClick={() => set({ effort: ef })}
          >
            <Bars n={EFFORT_BARS[ef]} />
            {s.effort[ef]}
          </button>
        ))}
      </div>

      <h3 className="form-sec">{s.secNotes}</h3>
      <div className="notes-bar">
        <span className="hint">{s.notesTools}</span>
        <div className="seg small">
          <button type="button" className={!form.notesPreview ? 'active' : ''} onClick={() => set({ notesPreview: false })}>
            {s.editTab}
          </button>
          <button type="button" className={form.notesPreview ? 'active' : ''} onClick={() => set({ notesPreview: true })}>
            {s.viewTab}
          </button>
        </div>
      </div>
      {form.notesPreview ? (
        <div className="notes-preview" dangerouslySetInnerHTML={renderNotes(form.notes || s.notesEmpty)} />
      ) : (
        <textarea
          aria-label={s.secNotes}
          className="notes-input"
          placeholder={s.notesPh}
          value={form.notes}
          maxLength={5000}
          disabled={off}
          onChange={(e) => set({ notes: e.target.value })}
        />
      )}

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="form-footer">
        <button
          type="button"
          className="quiet"
          disabled={off}
          onClick={() => { set({ ...emptyForm(initialKind, fixedDate) }); setTmplName(''); setError('') }}
        >
          {s.focusReset}
        </button>
        {templateMode ? (
          <>
            <button type="button" className="quiet" disabled={off} onClick={() => onTemplateSaved?.()}>
              {s.cancel}
            </button>
            <button type="button" disabled={off || !tmplName.trim()} onClick={saveTemplateMode}>
              {s.toTemplate}
            </button>
          </>
        ) : (
          <button disabled={off || !form.title.trim() || timeBlockBad}>{busy ? s.saving : s.create}</button>
        )}
      </div>
    </form>
  )
}

/* ---------- task card ---------- */

function EffortBadge({ effort, lang }: { effort: Effort; lang: Lang }) {
  const s = STR[lang]
  if (effort === 'none') return null
  return (
    <span className={`effort-badge effort-${effort}`} title={`${s.effortTitle}: ${s.effort[effort]}`}>
      <Bars n={EFFORT_BARS[effort]} small />
      {s.effort[effort]}
    </span>
  )
}

function ConfirmButton({
  className,
  idle,
  ask,
  label,
  disabled,
  onConfirm,
}: {
  className?: string
  idle: string
  ask: string
  label: string
  disabled?: boolean
  onConfirm: () => void
}) {
  const [arming, setArming] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
    },
    [],
  )
  if (!arming)
    return (
      <button
        className={className}
        title={label}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          setArming(true)
          timer.current = window.setTimeout(() => setArming(false), 4000)
        }}
      >
        {idle}
      </button>
    )
  return (
    <button
      className={className}
      title={ask}
      onClick={() => {
        if (timer.current) window.clearTimeout(timer.current)
        setArming(false)
        onConfirm()
      }}
    >
      {ask}
    </button>
  )
}

function TaskCard({
  task,
  subtasks,
  today,
  lang,
  notify,
  onChanged,
  onDeleted,
  onAddSub,
}: {
  task: Task
  subtasks: Task[]
  today: string
  lang: Lang
  notify: (text: string) => void
  onChanged: (t: Task) => void
  onDeleted: (root: Task, related: Task[]) => void
  onAddSub: (parent: Task, title: string) => Promise<void>
}) {
  const s = STR[lang]
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [subTitle, setSubTitle] = useState('')
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description)
  const [dueDate, setDueDate] = useState(task.dueDate ?? '')
  const [dueTime, setDueTime] = useState(task.dueTime ?? '')
  const [priority, setPriority] = useState<Priority>(task.priority)
  const [effort, setEffort] = useState<Effort>(task.effort)
  const [category, setCategory] = useState<Category>(task.category)
  const [recurrence, setRecurrence] = useState<Recurrence>(task.recurrence)
  const [reminderTime, setReminderTime] = useState(task.reminderTime ?? '')
  const [timeStart, setTimeStart] = useState(task.timeStart ?? '')
  const [timeEnd, setTimeEnd] = useState(task.timeEnd ?? '')
  const [notes, setNotes] = useState(task.notes)
  const [editError, setEditError] = useState('')

  function resetEdit() {
    setEditError('')
    setTitle(task.title)
    setDescription(task.description)
    setDueDate(task.dueDate ?? '')
    setDueTime(task.dueTime ?? '')
    setPriority(task.priority)
    setEffort(task.effort)
    setCategory(task.category)
    setRecurrence(task.recurrence)
    setReminderTime(task.reminderTime ?? '')
    setTimeStart(task.timeStart ?? '')
    setTimeEnd(task.timeEnd ?? '')
    setNotes(task.notes)
  }

  async function patch(patchBody: Record<string, unknown>) {
    setBusy(true)
    try {
      const { task: updated } = await request<{ task: Task }>(
        `/api/tasks/${task.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: task.title,
            description: task.description,
            kind: task.kind,
            dueDate: task.dueDate,
            dueTime: task.dueTime,
            completed: task.completed,
            important: task.important,
            parentId: task.parentId,
            priority: task.priority,
            effort: task.effort,
            category: task.category,
            tags: task.tags,
            notes: task.notes,
            recurrence: task.recurrence,
            reminderTime: task.reminderTime,
            timeStart: task.timeStart,
            timeEnd: task.timeEnd,
            ...patchBody,
          }),
        },
      )
      onChanged(updated)
    } finally {
      setBusy(false)
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (timeStart && timeEnd && timeEnd < timeStart) {
      setEditError(s.timeOrderBad)
      return
    }
    await patch({
      title: title.trim() || task.title,
      description: description.trim(),
      dueDate: dueDate || null,
      dueTime: dueTime || null,
      priority,
      important: priority === 'high' ? true : task.priority === 'high' ? false : task.important,
      effort,
      category,
      recurrence,
      reminderTime: reminderTime || null,
      timeStart: timeStart || null,
      timeEnd: timeEnd || null,
      notes: notes.trim(),
    })
    setEditing(false)
  }

  const doneCount = subtasks.filter((x) => x.completed).length
  const overdue = isOverdue(task, today)

  return (
    <li className={`task${task.completed ? ' done' : ''}${task.important ? ' important' : ''}${overdue ? ' overdue' : ''}`}>
      <div className="task-main">
        <button
          className="checkbox"
          aria-label={task.completed ? s.reopen : s.markDone}
          disabled={busy}
          onClick={() => {
            // Done means every subtask is done: block, don't silently allow.
            if (!task.completed && subtasks.some((x) => !x.completed)) {
              notify(s.subOpenBlock)
              return
            }
            void patch({ completed: !task.completed })
          }}
        >
          {task.completed ? '✓' : ''}
        </button>
        <div className="task-body">
          {editing ? (
            <form onSubmit={saveEdit} className="edit-form">
              <input value={title} maxLength={200} aria-label={s.nameAria} onChange={(e) => setTitle(e.target.value)} />
              <textarea value={description} maxLength={2000} placeholder={s.detailsEditPh} onChange={(e) => setDescription(e.target.value)} />
              <div className="edit-grid">
                <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
              </div>
              <div className="edit-grid">
                <select value={priority} aria-label={s.prioAria} onChange={(e) => setPriority(e.target.value as Priority)}>
                  {(Object.keys(s.prio) as Priority[]).map((p) => (
                    <option key={p} value={p}>{s.prio[p]}</option>
                  ))}
                </select>
                <select value={effort} aria-label={s.effortAria} onChange={(e) => setEffort(e.target.value as Effort)}>
                  {(Object.keys(s.effort) as Effort[]).map((f) => (
                    <option key={f} value={f}>{s.effort[f]}</option>
                  ))}
                </select>
              </div>
              <div className="edit-grid">
                <select value={category} aria-label={s.catAria} onChange={(e) => setCategory(e.target.value as Category)}>
                  <option value="">{s.noCat}</option>
                  <option value="work">{s.cat.work}</option>
                  <option value="personal">{s.cat.personal}</option>
                  <option value="shopping">{s.cat.shopping}</option>
                </select>
                <select value={recurrence} aria-label={s.recurAria} onChange={(e) => setRecurrence(e.target.value as Recurrence)}>
                  {(Object.keys(s.recur) as Recurrence[]).map((r) => (
                    <option key={r} value={r}>{s.recur[r]}</option>
                  ))}
                </select>
              </div>
              <div className="edit-grid">
                <input type="time" value={reminderTime} aria-label={s.reminderAria} onChange={(e) => setReminderTime(e.target.value)} />
                <input type="time" value={timeStart} aria-label={s.blockStart} onChange={(e) => setTimeStart(e.target.value)} />
                <input type="time" value={timeEnd} aria-label={s.blockEnd} min={timeStart || undefined} onChange={(e) => setTimeEnd(e.target.value)} />
              </div>
              <textarea value={notes} maxLength={5000} placeholder={s.notesEditPh} onChange={(e) => setNotes(e.target.value)} />
              {timeStart && timeEnd && timeEnd < timeStart && (
                <p role="alert" className="error">{s.timeOrderBad}</p>
              )}
              {editError && (
                <p role="alert" className="error">{editError}</p>
              )}
              <div className="edit-actions">
                <button type="submit" disabled={busy}>{s.save}</button>
                <button type="button" className="quiet" onClick={() => { resetEdit(); setEditing(false) }}>
                  {s.cancel}
                </button>
              </div>
            </form>
          ) : (
            <>
              {task.category && (
                <div className={`task-cat cat-${task.category}`}>
                  {s.cat[task.category as Exclude<Category, ''>]}
                </div>
              )}
              <div className="task-title">
                <span>{task.title}</span>
                {task.important && <span className="star" title={s.starred}>★</span>}
                <button
                  className="quiet small pencil"
                  title={s.editTask}
                  aria-label={s.editTaskTitle}
                  onClick={() => { resetEdit(); setEditing(true) }}
                >
                  ✎
                </button>
              </div>
              {task.description && <p className="task-desc">{task.description}</p>}
              {task.notes && (
                <div className="task-notes" dangerouslySetInnerHTML={renderNotes(task.notes)} />
              )}
              {subtasks.length > 0 && (
                <div className="progress-row">
                  <div className="progress" role="progressbar" aria-valuenow={doneCount} aria-valuemax={subtasks.length}>
                    <span style={{ width: `${Math.round((doneCount / subtasks.length) * 100)}%` }} />
                  </div>
                  <button className="quiet small" onClick={() => setOpen(!open)}>
                    {doneCount}/{subtasks.length} {open ? '▲' : '▼'}
                  </button>
                </div>
              )}
              <div className="task-meta">
                <span className="pill">{s.kind[task.kind]}</span>
                {task.dueDate && (
                  <span className={`date${overdue ? ' late' : ''}`}>
                    📅 {fmtDate(task.dueDate, lang)}
                    {task.dueTime ? ` · ${task.dueTime}` : ''}
                  </span>
                )}
                {overdue && <span className="badge-overdue">{s.overdueBadge}</span>}
                {task.priority !== 'none' && (
                  <span className={`prio-badge prio-${task.priority}`}>
                    <span className="prio-dot" />{s.prio[task.priority]}
                  </span>
                )}
                <EffortBadge effort={task.effort} lang={lang} />
                {task.recurrence !== 'none' && (
                  <span className="pill recur" title={s.secRecur}>⟳ {s.recur[task.recurrence]}</span>
                )}
                {task.reminderTime && (
                  <span className="pill bell" title={`${s.bellAt} ${task.reminderTime}`}>🔔 {task.reminderTime}</span>
                )}
                {(task.timeStart || task.timeEnd) && (
                  <span className="pill">🕒 {task.timeStart || '…'}–{task.timeEnd || '…'}</span>
                )}
                {task.tags.map((t) => (
                  <span key={t} className="tag-mini">#{t}</span>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="task-actions">
          <button
            className="quiet small"
            title={task.important ? s.starOn : s.starOff}
            disabled={busy}
            onClick={() => void patch({ important: !task.important })}
          >
            {task.important ? '★' : '☆'}
          </button>
          <ConfirmButton
            className="quiet small danger"
            idle="✕"
            ask={s.delAsk}
            label={s.confirmDelete}
            disabled={busy}
            onConfirm={() => onDeleted(task, [task, ...subtasks])}
          />
        </div>
      </div>
      {(open || subtasks.length === 0) && !editing && (
        <div className="subtasks">
          {open &&
            subtasks.map((sub) => (
              <div key={sub.id} className={`sub${sub.completed ? ' done' : ''}`}>
                <button
                  className="checkbox sm"
                  aria-label={s.subDoneAria}
                  onClick={() =>
                    request<{ task: Task }>(`/api/tasks/${sub.id}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ title: sub.title, completed: !sub.completed, parentId: sub.parentId }),
                    }).then(({ task: u }) => {
                      onChanged(u)
                      // An unchecked subtask reopens its parent: a done task
                      // cannot have open subtasks.
                      if (!u.completed && task.completed)
                        void patch({ completed: false })
                    })
                  }
                >
                  {sub.completed ? '✓' : ''}
                </button>
                <span>{sub.title}</span>
                <ConfirmButton
                  className="quiet small danger"
                  idle="✕"
                  ask={s.delAsk}
                  label={s.confirmDelete}
                  onConfirm={() => onDeleted(sub, [sub])}
                />
              </div>
            ))}
          <form
            className="sub-add"
            onSubmit={(e) => {
              e.preventDefault()
              if (!subTitle.trim()) return
              void onAddSub(task, subTitle.trim()).then(() => {
                setSubTitle('')
                setOpen(true)
              })
            }}
          >
            <input
              placeholder={s.subAddPh}
              value={subTitle}
              maxLength={200}
              onChange={(e) => setSubTitle(e.target.value)}
            />
            <button className="quiet small" disabled={!subTitle.trim()}>
              {s.subAdd}
            </button>
          </form>
        </div>
      )}
    </li>
  )
}

/* ---------- calendar ---------- */

function MonthCalendar({
  tasks,
  selected,
  onSelect,
  lang,
}: {
  tasks: Task[]
  selected: string
  onSelect: (date: string) => void
  lang: Lang
}) {
  const s = STR[lang]
  const [cursor, setCursor] = useState(() => selected.slice(0, 7))
  const [weeks2, setWeeks2] = useState(false)
  const today = todayStr()
  // Calendar dots follow task priority: low = green, medium = yellow,
  // high = red, none set = hollow with a green outline. When every task
  // of the day is done, all dots turn gray.
  const byDate = useMemo(() => {
    const map = new Map<string, { dots: string[]; allDone: boolean }>()
    const tasksOn = (date: string) => tasks.filter((t) => !t.parentId && t.dueDate === date)
    for (const t of tasks) {
      if (!t.dueDate || t.parentId) continue
      if (map.has(t.dueDate)) continue
      const day = tasksOn(t.dueDate)
      const prios = new Set(day.map((x) => x.priority ?? 'none'))
      const order: Priority[] = ['high', 'medium', 'low']
      const dots = [
        ...order.filter((p) => prios.has(p)).map((p) => `dot p-${p}`),
        ...(prios.has('none') ? ['dot p-none'] : []),
      ]
      map.set(t.dueDate, {
        dots,
        allDone: day.length > 0 && day.every((x) => x.completed),
      })
    }
    return map
  }, [tasks])

  const [year, month] = cursor.split('-').map(Number)
  let cells: (string | null)[]
  if (weeks2) {
    const [sy, sm, sd] = selected.split('-').map(Number)
    const base = new Date(sy, sm - 1, sd)
    const monday = new Date(base)
    monday.setDate(base.getDate() - ((base.getDay() + 6) % 7))
    cells = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(monday)
      d.setDate(monday.getDate() + i)
      return dayKey(d)
    })
  } else {
    const first = new Date(year, month - 1, 1)
    const offset = (first.getDay() + 6) % 7
    const daysInMonth = new Date(year, month, 0).getDate()
    cells = [
      ...Array<string | null>(offset).fill(null),
      ...Array.from({ length: daysInMonth }, (_, i) => {
        return `${year}-${pad2(month)}-${pad2(i + 1)}`
      }),
    ]
    while (cells.length % 7 !== 0) cells.push(null)
  }

  function shift(delta: number) {
    if (weeks2) {
      const [sy, sm, sd] = selected.split('-').map(Number)
      const d = new Date(sy, sm - 1, sd)
      d.setDate(d.getDate() + delta * 14)
      onSelect(dayKey(d))
      setCursor(dayKey(d).slice(0, 7))
      return
    }
    const d = new Date(year, month - 1 + delta, 1)
    setCursor(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`)
  }

  const label = new Date(year, month - 1, 1).toLocaleDateString(LOCALE[lang], {
    month: 'long',
    year: 'numeric',
  })

  return (
    <div className="card calendar">
      <div className="cal-head">
        <button className="quiet" onClick={() => shift(-1)} aria-label={s.calBack}>←</button>
        <strong style={{ textTransform: 'capitalize' }}>{label}</strong>
        <button className="quiet" onClick={() => shift(1)} aria-label={s.calFwd}>→</button>
      </div>
      <div className="seg cal-toggle">
        <button className={weeks2 ? 'active' : ''} onClick={() => setWeeks2(true)}>{s.weeks2}</button>
        <button className={!weeks2 ? 'active' : ''} onClick={() => setWeeks2(false)}>{s.monthV}</button>
      </div>
      <div className="cal-grid cal-week">
        {WEEKDAYS[lang].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="cal-grid">
        {cells.map((date, i) =>
          date ? (
            <button
              key={`${date}-${i}`}
              className={`day${date === selected ? ' selected' : ''}${date === today ? ' today' : ''}${byDate.get(date)?.allDone ? ' alldone' : ''}`}
              onClick={() => { onSelect(date); setCursor(date.slice(0, 7)) }}
            >
              <span>{Number(date.slice(8))}</span>
              <span className="dots">
                {(byDate.get(date)?.dots ?? []).map((cls) => (
                  <span
                    key={cls}
                    className={`${cls}${byDate.get(date)?.allDone ? ' done' : ''}`}
                  />
                ))}
              </span>
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  )
}

/* ---------- focus timer ---------- */

function FocusTimer({ lang, onDone }: { lang: Lang; onDone?: () => void }) {
  const s = STR[lang]
  const PRESETS = [5, 15, 25, 50]
  const [hours, setHours] = useState(0)
  const [mins, setMins] = useState(25)
  const wasRunning = useRef(false)
  const total = hours * 3600 + mins * 60
  const [left, setLeft] = useState(25 * 60)
  const [running, setRunning] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (!running) return
    timer.current = window.setInterval(() => {
      setLeft((v) => {
        if (v <= 1) {
          setRunning(false)
          return 0
        }
        return v - 1
      })
    }, 1000)
    return () => {
      if (timer.current) window.clearInterval(timer.current)
    }
  }, [running])

  useEffect(() => {
    setLeft(hours * 3600 + mins * 60)
  }, [hours, mins])
  // Notify once when a started session reaches zero (ignores untouched 0:00).
  useEffect(() => {
    if (left === 0 && total > 0 && wasRunning.current) {
      wasRunning.current = false
      onDone?.()
    }
  }, [left, total, onDone])

  const clampH = (v: number) => Math.max(0, Math.min(23, v))
  const clampM = (v: number) => Math.max(0, Math.min(59, v))
  const stepH = (d: number) => { setRunning(false); setHours((h) => clampH(h + d)) }
  const stepM = (d: number) => { setRunning(false); setMins((m) => clampM(m + d)) }
  const hh = Math.floor(left / 3600)
  const mm = pad2(Math.floor((left % 3600) / 60))
  const ss = pad2(left % 60)
  return (
    <div className="focus">
      <div className="focus-presets">
        {PRESETS.map((p) => (
          <button key={p} className={hours === 0 && mins === p && !running ? 'active' : ''} onClick={() => { setRunning(false); setHours(0); setMins(p) }}>
            {p} {s.min}
          </button>
        ))}
      </div>
      <div className="focus-custom">
        <span>{s.customL}:</span>
        <label>
          {s.hoursL}
          <span className="stepper">
            <button type="button" className="quiet" aria-label={`${s.hoursL} −`} onClick={() => stepH(-1)}>−</button>
            <input
              type="number" min={0} max={23} value={hours}
              onChange={(e) => { setRunning(false); setHours(clampH(Number(e.target.value) || 0)) }}
            />
            <button type="button" className="quiet" aria-label={`${s.hoursL} +`} onClick={() => stepH(1)}>+</button>
          </span>
        </label>
        <label>
          {s.minsL}
          <span className="stepper">
            <button type="button" className="quiet" aria-label={`${s.minsL} −`} onClick={() => stepM(-5)}>−</button>
            <input
              type="number" min={0} max={59} value={mins}
              onChange={(e) => { setRunning(false); setMins(clampM(Number(e.target.value) || 0)) }}
            />
            <button type="button" className="quiet" aria-label={`${s.minsL} +`} onClick={() => stepM(5)}>+</button>
          </span>
        </label>
      </div>
      <div className="focus-time" role="timer">{hh > 0 ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`}</div>
      {left === 0 && <p className="notice">{s.focusDone}</p>}
      <div className="focus-actions">
        <button disabled={total === 0} onClick={() => { if (!running) wasRunning.current = true; setRunning(!running) }}>{running ? s.focusPause : s.focusStart}</button>
        <button className="quiet" onClick={() => { setRunning(false); setLeft(total) }}>
          {s.focusReset}
        </button>
      </div>
    </div>
  )
}

/* ---------- finance ---------- */

function FxSettings({ lang, enabled, online, notify }: {
  lang: Lang
  enabled: boolean
  online: boolean
  notify: (text: string) => void
}) {
  const s = STR[lang]
  const [eurRub, setEurRub] = useState('')
  const [usdRub, setUsdRub] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const disabled = !enabled || !online || busy

  async function load() {
    if (!enabled) return
    try {
      const { rates } = await request<{ rates: FxRates | null }>('/api/finance/fx')
      if (rates) {
        setEurRub(`${rates.eurRub}`)
        setUsdRub(`${rates.usdRub}`)
      }
    } catch {
      /* keep empty inputs; saving will surface the error */
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])

  async function save() {
    const eur = Number(eurRub)
    const usd = Number(usdRub)
    if (!Number.isFinite(eur) || eur <= 0 || !Number.isFinite(usd) || usd <= 0) return
    if (busy) return
          setBusy(true)
    setError('')
    try {
      await request('/api/finance/fx', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eurRub: eur, usdRub: usd }),
      })
      notify(s.fxSaved)
    } catch (err) {
      setError(err instanceof Error ? err.message : s.reqFailed)
    } finally {
      setBusy(false)
    }
  }

  const ratesOk =
    Number.isFinite(Number(eurRub)) && Number(eurRub) > 0 &&
    Number.isFinite(Number(usdRub)) && Number(usdRub) > 0
  return (
    <section aria-label={s.fxTitle}>
      <h3 className="feat-title">{s.fxTitle}</h3>
      <p className="hint">{s.fxDesc}</p>
      <div className="form-grid">
        <label>
          {s.fxEurRub}
          <input
            type="number"
            min={0}
            value={eurRub}
            disabled={disabled}
            onChange={(e) => setEurRub(e.target.value)}
          />
        </label>
        <label>
          {s.fxUsdRub}
          <input
            type="number"
            min={0}
            value={usdRub}
            disabled={disabled}
            onChange={(e) => setUsdRub(e.target.value)}
          />
        </label>
      </div>
      <div className="form-footer">
        <button disabled={disabled || !ratesOk} onClick={() => void save()}>
          {s.fxSave}
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  )
}

function FinanceTab({ lang, enabled, online, notify }: {
  lang: Lang
  enabled: boolean
  online: boolean
  notify: (text: string) => void
}) {
  const s = STR[lang]
  const [currency, setCurrency] = useState<FinanceCurrency>('RUB')
  const [month, setMonth] = useState(() => todayStr().slice(0, 7))
  const [filterCat, setFilterCat] = useState<'' | FinanceCategory>('')
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [chartTx, setChartTx] = useState<Transaction[]>([])
  const [goalTitle, setGoalTitle] = useState('')
  const [goalType, setGoalType] = useState<'saving' | 'limit'>('saving')
  const [goalTarget, setGoalTarget] = useState('')
  const [goalDeadline, setGoalDeadline] = useState('')
  const [summary, setSummary] = useState<FinanceSummary | null>(null)
  const [fx, setFx] = useState<FxRates | null>(null)
  const [wallets, setWallets] = useState<Wallet[]>([])
  const [loading, setLoading] = useState(false)
  const [amount, setAmount] = useState('')
  const [txnType, setTxnType] = useState<'income' | 'expense'>('expense')
  const [category, setCategory] = useState<FinanceCategory>('food')
  const [date, setDate] = useState(() => todayStr())
  const [comment, setComment] = useState('')
  const [walletInput, setWalletInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const disabled = !enabled || !online || busy
  const goalList = summary?.goals ?? []

  async function load() {
    if (!enabled) return
    setLoading(true)
    try {
      const catQuery = filterCat ? `&category=${filterCat}` : ''
      const [txRes, allRes, wRes, fxRes] = await Promise.all([
        request<{ transactions: Transaction[] }>(
          `/api/finance/transactions?month=${month}${catQuery}`,
        ),
        request<{ transactions: Transaction[] }>('/api/finance/transactions'),
        request<{ wallets: Wallet[] }>('/api/finance/wallets'),
        request<{ rates: FxRates | null }>('/api/finance/fx'),
      ])
      const rates = fxRes.rates
      setFx(rates)
      setWallets(wRes.wallets)
      if (!rates) {
        const mine = (list: Transaction[]) =>
          list.filter((t) => t.currency === currency)
        setTransactions(mine(txRes.transactions))
        setChartTx(mine(allRes.transactions))
        const sumRes = await request<FinanceSummary>(
          `/api/finance/summary?currency=${currency}&month=${month}`,
        )
        setSummary(sumRes)
        const current = wRes.wallets.find((w) => w.currency === currency)
        setWalletInput(current ? `${current.baseAmount}` : '0')
        return
      }
      // Rates exist: show everything converted into the open tab.
      // Saved rows stay in their own currency; only the view converts.
      setTransactions(
        txRes.transactions.map((t) => convertTransaction(t, currency, rates)),
      )
      setChartTx(
        allRes.transactions.map((t) => convertTransaction(t, currency, rates)),
      )
      const sums = await Promise.all(
        FINANCE_CURRENCIES.map((c) =>
          request<FinanceSummary>(
            `/api/finance/summary?currency=${c}&month=${month}`,
          ),
        ),
      )
      const merged = mergeSummaries(sums, currency, rates)
      setSummary(merged)
      setWalletInput(`${merged.base}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : s.reqFailed)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, currency, month, filterCat])

  const send = (path: string, method: string, body: unknown) =>
    request(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  /** One write: guard, clear error, run, then reload the tab data. */
  async function write(action: () => Promise<unknown>, done?: () => void) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
      done?.()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : s.reqFailed)
    } finally {
      setBusy(false)
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const value = Number(amount)
    if (!Number.isFinite(value) || value <= 0) return
    void write(
      () =>
        send('/api/finance/transactions', 'POST', {
          type: txnType,
          amount: value,
          currency,
          category,
          date: date || todayStr(),
          comment: comment.trim(),
        }),
      () => {
        setAmount('')
        setComment('')
        notify(s.finSaved)
      },
    )
  }

  function saveWallet() {
    const value = Number(walletInput)
    if (!Number.isFinite(value) || value < 0) return
    if (!fx) {
      return void write(
        () => send('/api/finance/wallets', 'PUT', { currency, baseAmount: value }),
        () => notify(s.finWalletSaved),
      )
    }
    // The input shows the converted total: adjust only this tab's native
    // wallet so the total matches, other currencies stay untouched.
    const others = wallets
      .filter((w) => w.currency !== currency)
      .reduce(
        (sum, w) => sum + convertAmount(w.baseAmount, w.currency, currency, fx),
        0,
      )
    const native = Math.max(0, round2(value - round2(others)))
    void write(
      () => send('/api/finance/wallets', 'PUT', { currency, baseAmount: native }),
      () => notify(s.finWalletSaved),
    )
  }

  function remove(id: string) {
    void write(() => request(`/api/finance/transactions/${id}`, { method: 'DELETE' }))
  }

  function createGoal(e: React.FormEvent) {
    e.preventDefault()
    const target = Number(goalTarget)
    if (!goalTitle.trim() || !Number.isFinite(target) || target <= 0) return
    void write(
      () =>
        send('/api/finance/goals', 'POST', {
          title: goalTitle.trim().slice(0, 200),
          type: goalType,
          currency,
          targetAmount: target,
          deadline: goalDeadline || null,
        }),
      () => {
        setGoalTitle('')
        setGoalTarget('')
        setGoalDeadline('')
        notify(s.finGoalSaved)
      },
    )
  }

  function removeGoal(id: string) {
    void write(() => request(`/api/finance/goals/${id}`, { method: 'DELETE' }))
  }

  const catLabel = (c: string) =>
    c === '' ? '—' : (s.finCat[c as keyof typeof s.finCat] ?? c)
  const pieData = groupByCategory(transactions, 'expense')
  const pieTotal = pieData.reduce((sum, d) => sum + d.total, 0)
  const months6 = lastMonths(month, 6)
  const barData = groupByMonth(chartTx, months6)
  const barMax = Math.max(1, ...barData.flatMap((d) => [d.income, d.expense]))
  const pieColors = ['#4caf50', '#ff9800', '#2196f3', '#e91e63', '#9c27b0', '#795548', '#607d8b', '#ffc107', '#009688']
  // Donut segments: start offsets along the circle, top = 0.25.
  // Computed once here so the render below stays pure.
  const pieSegs: { frac: number; offset: number }[] = []
  let pieAcc = 0.25
  for (const d of pieData) {
    const frac = pieTotal > 0 ? d.total / pieTotal : 0
    pieSegs.push({ frac, offset: pieAcc * 100 })
    pieAcc -= frac
  }

  return (
    <section aria-label={s.tabFinance}>
      <div className="seg">
        {FINANCE_CURRENCIES.map((c) => (
          <button key={c} className={currency === c ? 'active' : ''} onClick={() => setCurrency(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="metrics">
        <div className="metric">
          <span className="metric-icon blue">₽</span>
          <strong className="blue">{summary ? summary.balance.toLocaleString(LOCALE[lang]) : '—'}</strong>
          <span>{s.finBalance} · {currency}</span>
        </div>
        <div className="metric">
          <span className="metric-icon green">+</span>
          <strong className="green">{summary ? summary.monthIncome.toLocaleString(LOCALE[lang]) : '—'}</strong>
          <span>{s.finIncome}</span>
        </div>
        <div className="metric">
          <span className="metric-icon red">−</span>
          <strong className="red">{summary ? summary.monthExpense.toLocaleString(LOCALE[lang]) : '—'}</strong>
          <span>{s.finExpense}</span>
        </div>
      </div>
      {fx && <p className="hint">{s.fxAutoHint}</p>}
      <div className="card" key={`charts-${currency}-${month}`}>
        <h3 className="form-sec">{s.finExpense} · {month}</h3>
        {pieData.length === 0 ? (
          <p className="hint">{s.finEmpty}</p>
        ) : (
          <>
            <svg viewBox="0 0 42 42" width="140" height="140" role="img" aria-label={`${s.finExpense}: ${pieTotal.toLocaleString(LOCALE[lang])} ${currency}`} className="fin-pie">
              <circle cx="21" cy="21" r="15.9" fill="none" strokeWidth="8" className="fin-pie-track" />
              {pieData.map((d, i) => {
                const { frac, offset } = pieSegs[i]
                const dash = `${frac * 100} 100`
                return (
                  <circle
                    key={`${d.category || 'none'}-${i}`}
                    className="fin-pie-seg"
                    style={{ '--seg': dash, animationDelay: `${i * 110}ms` } as React.CSSProperties}
                    cx="21"
                    cy="21"
                    r="15.9"
                    fill="none"
                    stroke={pieColors[i % pieColors.length]}
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={dash}
                    strokeDashoffset={offset}
                  />
                )
              })}
              <text x="21" y="21" textAnchor="middle" dominantBaseline="central" className="fin-pie-total">
                {pieTotal.toLocaleString(LOCALE[lang])}
              </text>
            </svg>
            <ul className="tags">
              {pieData.map((d, i) => (
                <li key={d.category || 'none'} className="tag-mini">
                  <span style={{ color: pieColors[i % pieColors.length] }}>●</span>{' '}
                  {catLabel(d.category)}: {d.total.toLocaleString(LOCALE[lang])} {currency}
                </li>
              ))}
            </ul>
          </>
        )}
        <h3 className="form-sec" style={{ marginTop: 12 }}>6 {s.finMonth}: {s.finIncome} / {s.finExpense}</h3>
        <svg viewBox="0 0 300 120" width="100%" height="120" role="img" aria-label={`6 ${s.finMonth}`} className="fin-bars">
          <defs>
            <linearGradient id="finInc" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#66bb6a" />
              <stop offset="1" stopColor="#2e7d32" />
            </linearGradient>
            <linearGradient id="finExp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ef5350" />
              <stop offset="1" stopColor="#b71c1c" />
            </linearGradient>
          </defs>
          <line x1="0" y1="100" x2="300" y2="100" className="fin-grid-line" />
          {barData.map((d, i) => {
            const x = 10 + i * 48
            const hI = Math.round((d.income / barMax) * 90)
            const hE = Math.round((d.expense / barMax) * 90)
            return (
              <g key={d.month}>
                <rect x={x} y={100 - hI} width={18} height={hI} rx="2" fill="url(#finInc)" className="fin-bar" style={{ animationDelay: `${i * 80}ms` }} />
                <rect x={x + 20} y={100 - hE} width={18} height={hE} rx="2" fill="url(#finExp)" className="fin-bar" style={{ animationDelay: `${i * 80 + 40}ms` }} />
                <text x={x + 9} y={112} textAnchor="middle" className="fin-chart-label">{d.month.slice(5)}</text>
              </g>
            )
          })}
        </svg>
        <ul className="tags">
          {barData.map((d) => (
            <li key={d.month} className="tag-mini">
              {d.month}: +{d.income.toLocaleString(LOCALE[lang])} / −{d.expense.toLocaleString(LOCALE[lang])} {currency}
            </li>
          ))}
        </ul>
      </div>
      <div className="card">
        <h3 className="form-sec">{s.finGoals} · {currency}</h3>
        <form onSubmit={createGoal}>
          <div className="form-grid">
            <label>
              {s.finGoalTitle}
              <input value={goalTitle} maxLength={200} disabled={disabled} onChange={(e) => setGoalTitle(e.target.value)} />
            </label>
            <label>
              {s.finTarget}
              <input type="number" min={0} step="0.01" value={goalTarget} disabled={disabled} onChange={(e) => setGoalTarget(e.target.value)} />
            </label>
          </div>
          <div className="choice-row" role="group" aria-label={s.finGoals}>
            {(['saving', 'limit'] as const).map((t) => (
              <button key={t} type="button" className={`choice${goalType === t ? ' active' : ''}`} disabled={disabled} onClick={() => setGoalType(t)}>
                {t === 'saving' ? s.finGoalSaving : s.finGoalLimit}
              </button>
            ))}
          </div>
          <div className="form-row">
            <label>
              {s.finDeadline}
              <input type="date" value={goalDeadline} disabled={disabled} onChange={(e) => setGoalDeadline(e.target.value)} />
            </label>
          </div>
          <div className="form-footer">
            <button disabled={disabled || !goalTitle.trim() || !goalTarget}>{busy ? s.saving : s.finCreateGoal}</button>
          </div>
        </form>
        {goalList.length === 0 ? (
          <p className="hint">{s.finNoGoals}</p>
        ) : (
          <ul className="tasks">
            {goalList.map((g) => (
              <li key={g.id} className="task">
                <div className="task-main">
                  <div className="task-body">
                    <div className="task-title"><span>{g.title}</span></div>
                    <div className="task-meta">
                      <span className="pill">{g.type === 'saving' ? s.finGoalSaving : s.finGoalLimit}</span>
                      <span className="pill">{g.targetAmount.toLocaleString(LOCALE[lang])} {g.currency}</span>
                      {g.deadline && <span className="date">📅 {g.deadline}</span>}
                    </div>
                    <div className="progress-row goal-progress">
                      <div className="progress" role="progressbar" aria-valuenow={Math.round(g.progress * 100)} aria-valuemax={100}>
                        <span style={{ width: `${Math.round(g.progress * 100)}%` }} />
                      </div>
                      <span className="hint">{s.finProgress} {Math.round(g.progress * 100)}% · {s.finRemaining} {g.remaining.toLocaleString(LOCALE[lang])} {g.currency}</span>
                    </div>
                  </div>
                  <div className="task-actions">
                    <ConfirmButton className="quiet small danger" idle="✕" ask={s.finDeleteAsk} label={s.finDeleteAsk} disabled={disabled} onConfirm={() => void removeGoal(g.id)} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="card form">
        <h3 className="form-sec">{s.finWallet}</h3>
        <div className="inline-add">
          <input
            aria-label={s.finWallet}
            type="number"
            min={0}
            value={walletInput}
            disabled={disabled}
            onChange={(e) => setWalletInput(e.target.value)}
          />
          <button type="button" disabled={disabled} onClick={() => void saveWallet()}>
            {s.finWalletSave}
          </button>
        </div>
      </div>
      <form className="card form" id="fin-add" onSubmit={submit}>
        <h3 className="form-sec">{s.finAdd} · {currency}</h3>
        <div className="form-grid">
          <label>
            {s.finAmount}
            <input
              type="number"
              min={0}
              step="0.01"
              value={amount}
              disabled={disabled}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            {s.finDate}
            <input type="date" value={date} disabled={disabled} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <div className="choice-row" role="group" aria-label={s.finType}>
          {(['income', 'expense'] as const).map((t) => (
            <button
              key={t}
              type="button"
              className={`choice${txnType === t ? ' active' : ''}`}
              disabled={disabled}
              onClick={() => setTxnType(t)}
            >
              {t === 'income' ? s.finIncomeOpt : s.finExpenseOpt}
            </button>
          ))}
        </div>
        <div className="form-grid">
          <label>
            {s.finCategory}
            <select value={category} disabled={disabled} onChange={(e) => setCategory(e.target.value as FinanceCategory)}>
              {FINANCE_CATEGORIES.map((c) => (
                <option key={c || 'none'} value={c}>
                  {catLabel(c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {s.finMonth}
            <input type="month" value={month} disabled={disabled} onChange={(e) => setMonth(e.target.value || todayStr().slice(0, 7))} />
          </label>
        </div>
        <div className="form-row">
          <input
            aria-label={s.finComment}
            placeholder={s.finComment}
            value={comment}
            maxLength={500}
            disabled={disabled}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="form-footer">
          <button disabled={disabled || !amount}>{busy ? s.saving : s.finAdd}</button>
        </div>
      </form>
      <div className="filters">
        <select value={filterCat} disabled={disabled} onChange={(e) => setFilterCat(e.target.value as '' | FinanceCategory)} aria-label={s.finCategory}>
          <option value="">{s.finAll}</option>
          {FINANCE_CATEGORIES.filter((c) => c !== '').map((c) => (
            <option key={c} value={c}>{catLabel(c)}</option>
          ))}
        </select>
      </div>
      {loading ? (
        <p className="empty">{s.loading}</p>
      ) : transactions.length === 0 ? (
        <div className="empty">
          <span aria-hidden="true">₽</span>
          <h3>{s.emptyTitle}</h3>
          <p>{s.finEmpty}</p>
        </div>
      ) : (
        <ul className="tasks fin-entries" key={`tx-${currency}-${month}-${filterCat}`}>
          {transactions.map((t, ti) => (
            <li key={t.id} className="task" style={{ animationDelay: `${Math.min(ti, 8) * 45}ms` }}>
              <div className="task-main">
                <div className="task-body">
                  <div className="task-title">
                    <span>{t.type === 'income' ? '+' : '−'}{t.amount.toLocaleString(LOCALE[lang])} {t.currency}</span>
                  </div>
                  <div className="task-meta">
                    <span className="pill">{t.type === 'income' ? s.finIncomeOpt : s.finExpenseOpt}</span>
                    {t.category && <span className="pill">{catLabel(t.category)}</span>}
                    <span className="date">📅 {t.date}</span>
                    {t.comment && <span>{t.comment}</span>}
                  </div>
                </div>
                <div className="task-actions">
                  <ConfirmButton
                    className="quiet small danger"
                    idle="✕"
                    ask={s.finDeleteAsk}
                    label={s.finDeleteAsk}
                    disabled={disabled}
                    onConfirm={() => void remove(t.id)}
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/* ---------- app ---------- */

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [tasks, setTasks] = useState<Task[]>([])
  // `?tab=tasks` (manifest shortcut) opens Tasker once, then is forgotten.
  const [tab, setTab] = useState<Tab>(
    () => parseInitialTab(window.location.search) ?? 'home',
  )
  const [filter, setFilter] = useState<'all' | 'active' | 'done'>('all')
  const [kindFilter, setKindFilter] = useState<'all' | TaskKind>('all')
  const [chip, setChip] = useState<ChipFilter>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'date' | 'title' | 'priority' | 'new'>('new')
  const [selectedDate, setSelectedDate] = useState(todayStr())
  const [error, setError] = useState('')
  const [lang, setLang] = useState<Lang>(detectLang)
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem('tasker-theme')
      // The old dark theme was replaced by glass.
      if (saved === 'dark') return 'glass'
      if (saved === 'light' || saved === 'glass' || saved === 'system')
        return saved
      return 'system'
    } catch {
      return 'system'
    }
  })
  const [templates, setTemplates] = useState<Template[]>(loadTemplates)
  const [toasts, setToasts] = useState<
    { id: number; text: string; actionLabel?: string; onAction?: () => void }[]
  >([])
  const toastId = useRef(0)
  const pendingDeletes = useRef(
    new Map<number, { rootId: string; snapshot: Task[]; timer: number }>(),
  )
  function persistPendingDeletes() {
    storePendingDeleteIds(
      [...pendingDeletes.current.values()].map((p) => p.rootId),
    )
  }
  const taskTitleRef = useRef<HTMLInputElement | null>(null)
  const plannerTitleRef = useRef<HTMLInputElement | null>(null)
  function pushToast(
    text: string,
    opts?: {
      actionLabel?: string
      onAction?: (toastId: number) => void
      ttl?: number
    },
  ) {
    toastId.current += 1
    const id = toastId.current
    const { actionLabel, onAction, ttl } = opts ?? {}
    // Toasts with actions (Undo) are never evicted by newer plain toasts,
    // so rapid consecutive deletes keep every undo available.
    setToasts((prev) => [
      ...prev.filter((t) => t.onAction).slice(-3),
      ...prev.filter((t) => !t.onAction).slice(-2),
      {
        id,
        text,
        actionLabel,
        onAction: onAction ? () => onAction(id) : undefined,
      },
    ])
    window.setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      ttl ?? 3500,
    )
    return id
  }
  function focusTitle(ref: RefObject<HTMLInputElement | null>) {
    ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 120)
  }
  const [feature, setFeature] = useState<'streaks' | null>(null)
  // Focus timer lives on Home now: a modal panel, not a Settings section.
  const [focusOpen, setFocusOpen] = useState(false)
  useEffect(() => {
    if (!focusOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocusOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusOpen])
  const [tplMode, setTplMode] = useState(false)
  const [appliedTemplate, setAppliedTemplate] = useState<FormState | null>(null)
  const [formKey, setFormKey] = useState(0)
  const [homeTemplates, setHomeTemplates] = useState(false)
  const [editingTplId, setEditingTplId] = useState<string | null>(null)
  const [appliedTplName, setAppliedTplName] = useState<string | null>(null)
  // Inline template menu on Home: which row is expanded + whether its
  // delete button is armed (two-step confirm).
  const [menu, setMenu] = useState<{ id: string; confirm: boolean } | null>(
    null,
  )
  // PWA: offline banner + install prompt state.
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  const installEvt = useRef<InstallPromptEvent | null>(null)
  const [canInstall, setCanInstall] = useState(false)
  // Push notifications (step 2): browser subscription synced with the server.
  const [pushState, setPushState] = useState<PushState>('off')
  const [pushBusy, setPushBusy] = useState(false)
  async function installApp() {
    const e = installEvt.current
    if (!e) return
    try {
      await e.prompt()
    } catch {
      /* dismissed: the button stays until the appinstalled event */
    }
  }
  async function runPushOp(op: () => Promise<void>) {
    setPushBusy(true)
    try {
      await op()
    } catch (e) {
      pushToast(e instanceof Error ? e.message : s.reqFailed)
    } finally {
      setPushBusy(false)
    }
  }
  async function enablePush() {
    await runPushOp(async () => {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') {
        setPushState('denied')
        return
      }
      const { key } = await request<{ key: string | null }>(
        '/api/push/vapid-key',
      )
      if (!key) {
        pushToast(s.notifNoServer)
        return
      }
      const sub = await subscribePush(key)
      await request('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          ...sub.toJSON(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      })
      setPushState('on')
      pushToast(s.notifEnabled)
    })
  }
  async function disablePush() {
    await runPushOp(async () => {
      const sub = await getPushSubscription()
      const endpoint = sub?.endpoint
      await unsubscribePush().catch(() => false)
      if (endpoint) {
        await request('/api/push/unsubscribe', {
          method: 'DELETE',
          body: JSON.stringify({ endpoint }),
        })
      }
      setPushState('off')
      pushToast(s.notifDisabled)
    })
  }
  async function testPush() {
    await runPushOp(async () => {
      await request('/api/push/test', { method: 'POST' })
      pushToast(s.notifTestSent)
    })
  }
  function focusTaskTitle() {
    window.setTimeout(() => taskTitleRef.current?.focus({ preventScroll: true }), 120)
  }
  function addNewTemplate() {
    setTplMode(true)
    setEditingTplId(null)
    setAppliedTemplate(emptyForm('task'))
    setAppliedTplName(null)
    setFormKey((k) => k + 1)
    setTab('tasks')
    focusTaskTitle()
  }
  function useTemplate(t: Template) {
    setTplMode(false)
    setEditingTplId(null)
    setAppliedTemplate(templateToForm(t))
    setAppliedTplName(null)
    setFormKey((k) => k + 1)
    setTab('tasks')
    focusTaskTitle()
  }
  function editTemplate(t: Template) {
    setMenu(null)
    setTplMode(true)
    setEditingTplId(t.id)
    setAppliedTemplate(templateToForm(t))
    setAppliedTplName(t.name)
    setFormKey((k) => k + 1)
    setTab('tasks')
    focusTaskTitle()
  }
  function finishTemplateMode() {
    setTplMode(false)
    setEditingTplId(null)
    setAppliedTemplate(null)
    setAppliedTplName(null)
    setFormKey((k) => k + 1)
  }
  const s = STR[lang]

  // PWA wiring: consume ?tab=, track connectivity, catch install prompt,
  // register the service worker and offer user-confirmed updates.
  useEffect(() => {
    cleanTabParam()
    return subscribeOnline(setOnline)
  }, [])

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      installEvt.current = e as InstallPromptEvent
      setCanInstall(true)
    }
    const onInstalled = () => {
      installEvt.current = null
      setCanInstall(false)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  useEffect(() => {
    if (!pushSupported()) {
      setPushState('unsupported')
      return
    }
    if (Notification.permission === 'denied') {
      setPushState('denied')
      return
    }
    void getPushSubscription().then((sub) =>
      setPushState(sub ? 'on' : 'off'),
    )
  }, [])

  useEffect(() => {
    registerServiceWorker(() => {
      const t = STR[detectLang()]
      pushToast(t.updateAvailable, {
        actionLabel: t.updateNow,
        onAction: () => applyServiceWorkerUpdate(),
        ttl: 15000,
      })
    })
  }, [])

  useEffect(() => {
    saveLang(lang)
    document.documentElement.lang = lang
  }, [lang])

  // System is the default white theme; glass is the 3D-glassmorphism theme.
  useEffect(() => {
    document.documentElement.dataset.theme =
      theme === 'glass' ? 'glass' : 'light'
    try {
      localStorage.setItem('tasker-theme', theme)
    } catch {
      /* ignore */
    }
  }, [theme])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const current = await request<Session>('/api/session')
        if (!live) return
        setSession(current)
        if (current.user && current.database) {
          // Flush deletes confirmed before a reload inside the undo window.
          for (const id of loadPendingDeleteIds()) {
            try {
              await request(`/api/tasks/${id}`, { method: 'DELETE' })
            } catch (e) {
              if (live && !(e instanceof RequestError && e.status === 404))
                setError(
                  e instanceof Error ? e.message : STR[detectLang()].loadError,
                )
            }
          }
          storePendingDeleteIds([])
          const result = await request<{ tasks: Task[] }>('/api/tasks')
          if (live) setTasks(result.tasks)
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : STR[detectLang()].loadError)
      } finally {
        if (live) setLoaded(true)
      }
    })()
    return () => {
      live = false
    }
  }, [])

  const enabled = Boolean(loaded && session?.user && session.database)
  const today = todayStr()
  const topLevel = useMemo(() => tasks.filter((t) => !t.parentId), [tasks])
  const subsOf = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const t of tasks) {
      if (!t.parentId) continue
      const list = map.get(t.parentId) ?? []
      list.push(t)
      map.set(t.parentId, list)
    }
    return map
  }, [tasks])

  function upsert(t: Task) {
    setTasks((prev) => {
      const i = prev.findIndex((x) => x.id === t.id)
      if (i >= 0) {
        const next = [...prev]
        next[i] = t
        return next
      }
      return [t, ...prev]
    })
  }
  // Optimistic delete: the UI updates at once, the server DELETE is sent
  // only after the undo window, so the toast action can restore the snapshot.
  function removeCascade(root: Task, related: Task[]) {
    const ids = new Set([root.id, ...related.map((t) => t.id)])
    const snapshot = tasks.filter((t) => ids.has(t.id))
    if (snapshot.length === 0) return
    setTasks((prev) => prev.filter((t) => !ids.has(t.id)))
    const id = pushToast(s.toastDeleted, {
      actionLabel: s.undo,
      onAction: undoDelete,
      ttl: UNDO_WINDOW_MS,
    })
    pendingDeletes.current.set(id, {
      rootId: root.id,
      snapshot,
      timer: window.setTimeout(() => commitDelete(id), UNDO_WINDOW_MS),
    })
    persistPendingDeletes()
  }
  function restoreSnapshot(snapshot: Task[]) {
    setTasks((prev) => {
      const ids = new Set(prev.map((t) => t.id))
      return [...snapshot.filter((t) => !ids.has(t.id)), ...prev]
    })
  }
  function undoDelete(toastId: number) {
    const pending = pendingDeletes.current.get(toastId)
    if (!pending) return
    window.clearTimeout(pending.timer)
    pendingDeletes.current.delete(toastId)
    persistPendingDeletes()
    restoreSnapshot(pending.snapshot)
    setToasts((prev) => prev.filter((t) => t.id !== toastId))
  }
  function commitDelete(toastId: number) {
    const pending = pendingDeletes.current.get(toastId)
    if (!pending) return
    pendingDeletes.current.delete(toastId)
    persistPendingDeletes()
    setToasts((prev) => prev.filter((t) => t.id !== toastId))
    void request(`/api/tasks/${pending.rootId}`, { method: 'DELETE' }).catch(
      (e: unknown) => {
        // 404: already gone on the server (e.g. deleted from another
        // device), nothing to restore.
        if (e instanceof RequestError && e.status === 404) return
        restoreSnapshot(pending.snapshot)
        setError(e instanceof Error ? e.message : s.reqFailed)
      },
    )
  }
  async function addSub(parent: Task, title: string) {
    const { task } = await request<{ task: Task }>('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, kind: parent.kind, parentId: parent.id }),
    })
    upsert(task)
    // A new subtask reopens its parent: done tasks have no open subtasks.
    if (parent.completed) {
      const { task: reopened } = await request<{ task: Task }>(
        `/api/tasks/${parent.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: parent.title,
            completed: false,
            parentId: parent.parentId,
          }),
        },
      )
      upsert(reopened)
    }
  }
  function saveTemplate(t: Template) {
    setTemplates((prev) => {
      const next = prev.some((x) => x.id === t.id)
        ? prev.map((x) => (x.id === t.id ? t : x))
        : [t, ...prev].slice(0, 30)
      try {
        localStorage.setItem('tasker-templates', JSON.stringify(next))
      } catch {
        /* ignore */
      }
      return next
    })
    pushToast(s.toastTplSaved)
  }
  function deleteTemplate(id: string) {
    setTemplates((prev) => {
      const next = prev.filter((t) => t.id !== id)
      try {
        localStorage.setItem('tasker-templates', JSON.stringify(next))
      } catch {
        /* ignore */
      }
      return next
    })
  }
  function templateToForm(t: Template): FormState {
    return {
      ...emptyForm(t.kind),
      description: t.description,
      priority: t.priority,
      effort: t.effort,
      category: t.category,
      tags: t.tags,
      notes: t.notes,
      recurrence: t.recurrence,
      reminderTime: t.reminderTime,
      reminderOn: Boolean(t.reminderTime),
      timeStart: t.timeStart,
      timeEnd: t.timeEnd,
    }
  }

  function goTasks(patch: {
    status?: 'all' | 'active' | 'done'
    kind?: 'all' | TaskKind
    chip?: ChipFilter
  }) {
    if (patch.status) setFilter(patch.status)
    if (patch.kind) setKindFilter(patch.kind)
    setChip(patch.chip ?? null)
    setQuery('')
    setTab('tasks')
    // The dashboard promises a subsection, not just the tab: after the
    // switch, bring the list at the bottom of Tasker into view.
    window.setTimeout(() => {
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      document
        .getElementById('tasks-list')
        ?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' })
    }, 80)
  }

    // Quick action: open Finance at the top, then glide down to the entry form.
  // The form sits below async content (charts, goals), so scroll twice:
  // once when the tab mounts, once more after the layout settles — but
  // never yank the page if the user already scrolled elsewhere by hand.
  function goFinanceAdd() {
    setTab('finance')
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const scrollToForm = (corrective: boolean) => {
      const el = document.getElementById('fin-add')
      if (!el) return
      if (corrective) {
        const top = el.getBoundingClientRect().top
        if (top < 0 || top < window.innerHeight * 0.5) return
      }
      el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' })
    }
    window.setTimeout(() => scrollToForm(false), 150)
    window.setTimeout(() => scrollToForm(true), 900)
  }

  /* ----- derived ----- */
  const tasksTab = useMemo(
    () =>
      filterTasks(topLevel, {
        status: filter,
        kind: kindFilter,
        chip,
        query,
        sort,
        today,
        locale: LOCALE[lang],
      }),
    [topLevel, filter, kindFilter, chip, query, sort, today, lang],
  )

  const dayTasks = useMemo(
    () => topLevel.filter((t) => t.dueDate === selectedDate),
    [topLevel, selectedDate],
  )

  const summary = useMemo(() => {
    const total = topLevel.length
    const done = topLevel.filter((t) => t.completed).length
    const overdueList = topLevel.filter((t) => isOverdue(t, today))
    const rate = total === 0 ? 0 : Math.round((done / total) * 100)
    return {
      total,
      done,
      pending: total - done,
      doneToday: topLevel.filter(
        (t) => t.completed && t.completedAt && keyOfTs(t.completedAt) === today,
      ).length,
      upcoming: topLevel.filter((t) => !t.completed && t.dueDate && t.dueDate >= today).length,
      overdue: overdueList.length,
      nodate: topLevel.filter((t) => !t.completed && !t.dueDate).length,
      rate,
    }
  }, [topLevel, today])

  const streak = useMemo(() => {
    const days = new Set<string>()
    for (const t of tasks) {
      if (t.completed && t.completedAt) days.add(keyOfTs(t.completedAt))
    }
    let n = 0
    const cursor = new Date()
    if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1)
    while (days.has(dayKey(cursor))) {
      n += 1
      cursor.setDate(cursor.getDate() - 1)
    }
    return { days: n, totalDone: tasks.filter((t) => t.completed).length }
  }, [tasks])

  const badgeRules = useMemo(() => {
    return [
      streak.totalDone >= 1,
      streak.totalDone >= 10,
      streak.totalDone >= 50,
      streak.totalDone >= 100,
      streak.days >= 3,
      streak.days >= 7,
      streak.days >= 30,
      summary.rate === 100 && summary.total >= 5,
    ]
  }, [streak, summary])

  const selectedLabel = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(LOCALE[lang], {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
  }, [selectedDate, lang])

  const pushHint =
    pushState === 'unsupported'
      ? s.notifUnsupported
      : pushState === 'denied'
        ? s.notifDenied
        : pushState === 'on'
          ? s.notifOnD
          : s.notifD

  const formProps = {
    disabled: !enabled || !online,
    onSaved: upsert,
    onAddSub: addSub,
    onSaveTemplate: saveTemplate,
    lang,
    notify: pushToast,
  }

  return (
    <main>
      <header>
        <span className="wordmark">
          Tasker <span className="sync">· sync</span>
        </span>
        <div className="account">
          {session?.mode === 'local' ? (
            <span className="badge">{s.localPreview}</span>
          ) : session?.user ? (
            <>
              <span>{session.user.name || session.user.email || s.signedIn}</span>
              <form method="post" action="/auth/freebuff/signout">
                <button className="quiet">{s.signOut}</button>
              </form>
            </>
          ) : session?.mode === 'freebuff' ? (
            <a className="button" href="/auth/freebuff/signin?returnTo=%2F">
              {s.signIn}
            </a>
          ) : null}
        </div>
      </header>
      {!online && (
        <p className="offline-banner" role="alert">
          {s.offlineMsg}
        </p>
      )}

      <nav className="tabs" aria-label="Tasker">
        {(
          [
            ['home', s.tabHome],
            ['tasks', s.tabTasks],
            ['planner', s.tabPlanner],
            ['finance', s.tabFinance],
            ['settings', s.tabSettings],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      {session?.mode === 'local' && (
        <p className="notice">{s.noticeLocal}</p>
      )}
      {session && !enabled && session.mode !== 'local' && (
        <p className="notice">
          {session.mode === 'setup' || !session.database ? s.noticeSetup : s.noticeLogin}
        </p>
      )}
      {error && <p role="alert" className="error">{error}</p>}

      {tab === 'home' && (
        <section aria-label={s.tabHome}>
          <p className="greet">
            {greeting(new Date(), lang)} •{' '}
            {new Date().toLocaleDateString(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h2 className="home-title">Tasker</h2>
          <div className="metrics dash">
            <button className="metric metric-total" onClick={() => goTasks({ status: 'all', kind: 'all', chip: null })}>
              <strong>{summary.total}</strong>
              <span>{s.mTotal}</span>
            </button>
            <button className="metric metric-pending" onClick={() => goTasks({ status: 'active', kind: 'all', chip: null })}>
              <strong>{summary.pending}</strong>
              <span>{s.mPending}</span>
            </button>
            <button className="metric metric-today" onClick={() => goTasks({ status: 'all', kind: 'all', chip: 'todaydone' })}>
              <strong>{summary.doneToday}</strong>
              <span>{s.mDoneToday}</span>
            </button>
            <button className="metric metric-overdue" onClick={() => goTasks({ status: 'all', kind: 'all', chip: 'overdue' })}>
              <strong>{summary.overdue}</strong>
              <span>{s.mOverdue}</span>
            </button>
          </div>

          <h3 className="form-sec">⚡ {s.quickT}</h3>
          <div className="quick">
            <button onClick={() => setTab('tasks')}><span>+</span>{s.qTask}</button>
            <button onClick={() => setFocusOpen(true)}><span>◎</span>{s.qFocus}</button>
            <button onClick={() => setHomeTemplates((v) => !v)}><span>▦</span>{s.qTemplates}</button>
            <button onClick={() => goFinanceAdd()}><span>+⁄−</span>{s.qFinAdd}</button>
          </div>

          {focusOpen && (
            <div className="modal-backdrop" onClick={() => setFocusOpen(false)}>
              <div
                className="card modal"
                role="dialog"
                aria-modal="true"
                aria-label={s.fFocus}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="modal-head">
                  <strong>◎ {s.fFocus}</strong>
                  <button className="quiet small" onClick={() => setFocusOpen(false)}>
                    {s.focusClose}
                  </button>
                </div>
                <p className="hint">{s.fFocusD}</p>
                <FocusTimer lang={lang} onDone={() => pushToast(s.focusDone)} />
              </div>
            </div>
          )}
          {homeTemplates && (
            <div className="card">
              <h3 className="form-sec">▦ {s.fTmpl}</h3>
              {templates.length === 0 ? (
                <p className="hint">{s.tmplEmpty}</p>
              ) : (
                <ul className="tmpl-list">
                  {templates.map((t) => (
                    <li key={t.id}>
                      <div className="tmpl-row">
                        <span>{t.name} <small className="hint">{s.kind[t.kind]}</small></span>
                        <span className="tmpl-actions">
                          <button className="quiet small" onClick={() => useTemplate(t)}>{s.tmplUse}</button>
                          <button
                            className="quiet small"
                            aria-label={s.tmplMore}
                            aria-haspopup="menu"
                            aria-expanded={menu?.id === t.id}
                            onClick={() =>
                              setMenu(
                                menu?.id === t.id
                                  ? null
                                  : { id: t.id, confirm: false },
                              )
                            }
                          >
                            ⋯
                          </button>
                        </span>
                      </div>
                      {menu?.id === t.id && (
                        <div className="tmpl-menu" role="menu">
                          <button role="menuitem" className="quiet small" onClick={() => editTemplate(t)}>
                            {s.tmplEdit}
                          </button>
                          <button
                            role="menuitem"
                            className="quiet small danger"
                            onClick={() => {
                              if (menu?.id === t.id && menu.confirm) {
                                deleteTemplate(t.id)
                                setMenu(null)
                              } else {
                                setMenu({ id: t.id, confirm: true })
                              }
                            }}
                          >
                            {menu?.id === t.id && menu.confirm ? s.delAsk : s.delete}
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p><button onClick={addNewTemplate}>{s.tmplAddNew}</button></p>
            </div>
          )}

          <div className="card rate">
            <div className="ring" role="img" aria-label={`${s.completedPct} ${summary.rate}%`}>
              <svg viewBox="0 0 80 80" width="72" height="72">
                <circle cx="40" cy="40" r="34" fill="none" strokeWidth="9" className="ring-bg" />
                <circle
                  cx="40" cy="40" r="34" fill="none" strokeWidth="9" strokeLinecap="round"
                  className="ring-fg"
                  strokeDasharray={`${(summary.rate / 100) * 2 * Math.PI * 34} ${2 * Math.PI * 34}`}
                  transform="rotate(-90 40 40)"
                />
              </svg>
              <strong>{summary.rate}%</strong>
            </div>
            <div>
              <h3>{s.rateTitle}</h3>
              <p>{summary.done} {s.rateOf} {summary.total} {tasksWord(summary.total, lang)}</p>
            </div>
          </div>
        </section>
      )}

      {tab === 'tasks' && (
        <section aria-label={s.tabTasks}>
          <TaskForm
            key={formKey}
            initialKind="task"
            initialForm={appliedTemplate}
            initialTmplName={appliedTplName}
            editingTplId={editingTplId}
            templateMode={tplMode}
            onDraftConsumed={() => { setAppliedTemplate(null); setAppliedTplName(null) }}
            onTemplateSaved={finishTemplateMode}
            {...formProps}
            titleRef={taskTitleRef}
          />
          <div className="search-row">
            <input
              aria-label={s.searchAria}
              placeholder={s.searchPh}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select aria-label={s.sortAria} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="new">{s.sortNew}</option>
              <option value="date">{s.sortDate}</option>
              <option value="priority">{s.sortPrio}</option>
              <option value="title">{s.sortTitle}</option>
            </select>
          </div>
          <div className="chips" role="group" aria-label={s.filtersAria}>
            {(
              [
                ['upcoming', s.chipUpcoming, summary.upcoming],
                ['overdue', s.chipOverdue, summary.overdue],
                ['nodate', s.chipNoDate, summary.nodate],
                ['todaydone', s.chipToday, summary.doneToday],
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                className={`chip${chip === id ? ' active' : ''}`}
                onClick={() => setChip(chip === id ? null : id)}
              >
                {label} <span className="chip-n">{n}</span>
              </button>
            ))}
          </div>
          <div className="filters">
            <div className="seg">
              {(['all', 'active', 'done'] as const).map((f) => (
                <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
                  {f === 'all' ? s.segAll : f === 'active' ? s.segActive : s.segDone}
                </button>
              ))}
            </div>
            <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as 'all' | TaskKind)}>
              <option value="all">{s.kindAll}</option>
              <option value="goal">{s.kind.goal}</option>
              <option value="task">{s.kind.task}</option>
              <option value="todo">{s.kind.todo}</option>
              <option value="event">{s.kind.event}</option>
            </select>
          </div>
          {!loaded ? (
            <p className="empty">{s.loading}</p>
          ) : tasksTab.length === 0 ? (
            <div className="empty" id="tasks-list">
              <span aria-hidden="true">✳</span>
              <h3>{s.emptyTitle}</h3>
              <p>{s.emptyDesc}</p>
              <p><button onClick={() => focusTitle(taskTitleRef)}>{s.emptyCta}</button></p>
            </div>
          ) : (
            <ul className="tasks" id="tasks-list">
              {tasksTab.map((t) => (
                <TaskCard
                  key={t.id}
                  task={t}
                  subtasks={subsOf.get(t.id) ?? []}
                  today={today}
                  lang={lang}
                  notify={pushToast}
                  onChanged={upsert}
                  onDeleted={removeCascade}
                  onAddSub={addSub}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'planner' && (
        <div className="planner-grid">
          <MonthCalendar tasks={tasks} selected={selectedDate} onSelect={setSelectedDate} lang={lang} />
          <section aria-label={s.tabPlanner}>
            <div className="selected-bar">
              <span className="sel-date">📅 {selectedLabel}</span>
              <span className="sel-count">{dayTasks.length} {tasksWord(dayTasks.length, lang)}</span>
            </div>
            <TaskForm initialKind="event" fixedDate={selectedDate} {...formProps} titleRef={plannerTitleRef} />
            {dayTasks.length === 0 ? (
              <div className="empty">
                <span aria-hidden="true">📅</span>
                <h3>{s.emptyCalTitle}</h3>
                <p>{s.emptyCalDesc}</p>
                <p><button onClick={() => focusTitle(plannerTitleRef)}>{s.emptyCta}</button></p>
              </div>
            ) : (
              <ul className="tasks">
                {dayTasks.map((t) => (
                  <TaskCard
                    key={t.id}
                    task={t}
                    subtasks={subsOf.get(t.id) ?? []}
                    today={today}
                    lang={lang}
                    notify={pushToast}
                    onChanged={upsert}
                    onDeleted={removeCascade}
                    onAddSub={addSub}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === 'finance' && (
        <FinanceTab lang={lang} enabled={enabled} online={online} notify={pushToast} />
      )}

      {tab === 'settings' && (
        <div className="settings">
          <section aria-label={s.appearance}>
            <h3 className="feat-title">{s.appearance}</h3>
            <p className="hint">{s.appearanceD}</p>
            <div className="seg theme-seg">
              {(
                [
                  ['system', s.themeSys],
                  ['light', s.themeLight],
                  ['glass', s.themeGlass],
                ] as [Theme, string][]
              ).map(([id, label]) => (
                <button key={id} className={theme === id ? 'active' : ''} onClick={() => setTheme(id)}>
                  {label}
                </button>
              ))}
            </div>
            <h3 className="feat-title">{s.langT}</h3>
            <div className="seg theme-seg">
              {(
                [
                  ['ru', 'Русский'],
                  ['en', 'English'],
                ] as [Lang, string][]
              ).map(([id, label]) => (
                <button key={id} className={lang === id ? 'active' : ''} onClick={() => setLang(id)}>
                  {label}
                </button>
              ))}
            </div>
          </section>

          <section aria-label={s.appT}>
            <h3 className="feat-title">{s.appT}</h3>
            {isStandalone() ? (
              <p className="hint">{s.installedOk}</p>
            ) : (
              <>
                <p className="hint">{s.appD}</p>
                {canInstall && (
                  <p>
                    <button onClick={() => void installApp()}>
                      {s.installNow}
                    </button>
                  </p>
                )}
              </>
            )}
          </section>

          <section aria-label={s.notifT}>
            <h3 className="feat-title">{s.notifT}</h3>
            <p className="hint">{pushHint}</p>
            {pushState === 'off' && (
              <p>
                <button onClick={() => void enablePush()} disabled={pushBusy}>
                  {s.notifOn}
                </button>
              </p>
            )}
            {pushState === 'on' && (
              <>
                <p>
                  <button onClick={() => void testPush()} disabled={pushBusy}>
                    {s.notifTest}
                  </button>
                </p>
                <p>
                  <button
                    className="quiet"
                    onClick={() => void disablePush()}
                    disabled={pushBusy}
                  >
                    {s.notifOff}
                  </button>
                </p>
              </>
            )}
          </section>

          <FxSettings lang={lang} enabled={enabled} online={online} notify={pushToast} />

          <section aria-label={s.features}>
            <h3 className="feat-title">{s.features}</h3>

            <div className="feat">
              <button className="feat-head" onClick={() => setFeature(feature === 'streaks' ? null : 'streaks')}>
                <span className="feat-icon">🔥</span>
                <span className="feat-text">
                  <strong>{s.fStreak}</strong>
                  <small>{s.fStreakD}</small>
                </span>
                <span>{feature === 'streaks' ? '▲' : '›'}</span>
              </button>
              {feature === 'streaks' && (
                <div className="feat-body">
                  <p>
                    {s.streakNow} <strong>{streak.days} {daysWord(streak.days, lang)}</strong> •{' '}
                    {s.streakTotal} <strong>{streak.totalDone}</strong>
                  </p>
                  <ul className="badges">
                    {s.badges.map((b, i) => (
                      <li key={b.name} className={badgeRules[i] ? 'earned' : 'locked'}>
                        <strong>{b.name}</strong>
                        <small>{badgeRules[i] ? b.desc : `🔒 ${b.desc}`}</small>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span>{t.text}</span>
            {t.actionLabel && (
              <button className="toast-action" onClick={t.onAction}>
                {t.actionLabel}
              </button>
            )}
          </div>
        ))}
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
