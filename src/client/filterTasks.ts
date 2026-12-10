import type { Task, TaskKind } from '../shared/types'

export type StatusFilter = 'all' | 'active' | 'done'
export type ChipFilter =
  | 'upcoming'
  | 'overdue'
  | 'nodate'
  | 'todaydone'
  | null
export type SortMode = 'smart' | 'date' | 'title' | 'priority' | 'new'

export type FilterOptions = {
  status: StatusFilter
  kind: 'all' | TaskKind
  chip: ChipFilter
  query: string
  sort: SortMode
  /** YYYY-MM-DD, local */
  today: string
  locale: string
}

const PRIORITY_RANK: Record<Task['priority'], number> = {
  high: 0,
  medium: 1,
  low: 2,
  none: 3,
}

const dayOf = (ts: number): string => {
  const d = new Date(ts)
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

const isOverdue = (t: Task, today: string): boolean =>
  !t.completed && !!t.dueDate && t.dueDate < today

/** Pure: filters + sorts top-level tasks for the Tasker tab. Unit-tested.
 *  Shows every kind including events, so the list always matches the
 *  dashboard counters exactly. */
export function filterTasks(top: Task[], o: FilterOptions): Task[] {
  let list = [...top]
  if (o.kind !== 'all') list = list.filter((t) => t.kind === o.kind)
  if (o.status === 'active') list = list.filter((t) => !t.completed)
  if (o.status === 'done') list = list.filter((t) => t.completed)
  if (o.chip === 'upcoming')
    list = list.filter(
      (t) => !t.completed && t.dueDate && t.dueDate >= o.today,
    )
  if (o.chip === 'overdue') list = list.filter((t) => isOverdue(t, o.today))
  if (o.chip === 'nodate')
    list = list.filter((t) => !t.completed && !t.dueDate)
  if (o.chip === 'todaydone')
    list = list.filter(
      (t) => t.completed && t.completedAt && dayOf(t.completedAt) === o.today,
    )
  const q = o.query.trim().toLowerCase()
  if (q)
    list = list.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.notes.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q)),
    )
  const arr = [...list]
  // New-first is the permanent secondary rule: inside any chosen order,
  // newer tasks come before older ones when the primary keys tie.
  const newFirst = (a: Task, b: Task) => b.createdAt - a.createdAt
  switch (o.sort) {
    case 'title':
      return arr.sort(
        (a, b) => a.title.localeCompare(b.title, o.locale) || newFirst(a, b),
      )
    case 'priority':
      return arr.sort(
        (a, b) =>
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
          newFirst(a, b),
      )
    case 'date':
      return arr.sort(
        (a, b) =>
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
          (a.dueTime ?? '').localeCompare(b.dueTime ?? '') ||
          newFirst(a, b),
      )
    case 'new':
      return arr.sort((a, b) => b.createdAt - a.createdAt)
    default:
      return arr.sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1
        if (Boolean(a.important) !== Boolean(b.important))
          return a.important ? -1 : 1
        if ((a.dueDate ?? '') !== (b.dueDate ?? ''))
          return (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')
        return b.createdAt - a.createdAt
      })
  }
}
