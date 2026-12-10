import { expect, test } from 'bun:test'
import { filterTasks } from '../src/client/filterTasks'
import type { Task } from '../src/shared/types'

const base: Task = {
  id: 'x',
  title: 't',
  description: '',
  kind: 'task',
  dueDate: null,
  dueTime: null,
  completed: false,
  important: false,
  parentId: null,
  createdAt: 1000,
  updatedAt: 1000,
  priority: 'none',
  effort: 'none',
  category: '',
  tags: [],
  notes: '',
  recurrence: 'none',
  reminderTime: null,
  timeStart: null,
  timeEnd: null,
  completedAt: null,
}

const mk = (over: Partial<Task> & { id: string }): Task => ({ ...base, ...over })

const TODAY = '2026-12-07'
// completedAt timestamps for 2026-12-07 and 2026-12-06 (local midday)
const doneTodayTs = new Date(2026, 11, 7, 12, 0, 0).getTime()
const doneYesterdayTs = new Date(2026, 11, 6, 12, 0, 0).getTime()

const tasks: Task[] = [
  mk({ id: 'a', title: 'Овощи', kind: 'todo', dueDate: '2026-12-07', priority: 'high', important: true, createdAt: 100 }),
  mk({ id: 'b', title: 'Отчёт', kind: 'task', dueDate: '2026-12-01', createdAt: 200 }),
  mk({ id: 'c', title: 'Событие', kind: 'event', dueDate: '2026-12-07', createdAt: 300 }),
  mk({ id: 'd', title: 'Без даты', kind: 'goal', createdAt: 400, tags: ['дом'], notes: 'купить **молоко**' }),
  mk({ id: 'e', title: 'Готово сегодня', completed: true, completedAt: doneTodayTs, createdAt: 500 }),
  mk({ id: 'f', title: 'Готово вчера', completed: true, completedAt: doneYesterdayTs, createdAt: 600 }),
]

const all = {
  status: 'all' as const,
  kind: 'all' as const,
  chip: null,
  query: '',
  sort: 'new' as const,
  today: TODAY,
  locale: 'ru-RU',
}

test('events appear on the Tasker tab like any other kind', () => {
  const ids = filterTasks(tasks, all).map((t) => t.id)
  expect(ids).toContain('c')
  expect(ids).toHaveLength(6)
})

test('status and kind filters narrow the list', () => {
  expect(filterTasks(tasks, { ...all, status: 'active' }).map((t) => t.id).sort()).toEqual(['a', 'b', 'c', 'd'])
  expect(filterTasks(tasks, { ...all, status: 'done' }).map((t) => t.id).sort()).toEqual(['e', 'f'])
  expect(filterTasks(tasks, { ...all, kind: 'todo' }).map((t) => t.id)).toEqual(['a'])
  expect(filterTasks(tasks, { ...all, kind: 'goal' }).map((t) => t.id)).toEqual(['d'])
  expect(filterTasks(tasks, { ...all, kind: 'event' }).map((t) => t.id)).toEqual(['c'])
})

test('quick chips select upcoming, overdue, dateless and done-today', () => {
  expect(filterTasks(tasks, { ...all, chip: 'upcoming' }).map((t) => t.id)).toEqual(['c', 'a'])
  expect(filterTasks(tasks, { ...all, chip: 'overdue' }).map((t) => t.id)).toEqual(['b'])
  expect(filterTasks(tasks, { ...all, chip: 'nodate' }).map((t) => t.id).sort()).toEqual(['d'])
  expect(filterTasks(tasks, { ...all, chip: 'todaydone' }).map((t) => t.id)).toEqual(['e'])
})

test('dashboard metrics open exactly the counted tasks', () => {
  // Mirrors the goTasks() options behind each Home metric button.
  const total = filterTasks(tasks, { ...all, status: 'all', kind: 'all', chip: null })
  expect(total).toHaveLength(6) // summary.total counts events too
  const pending = filterTasks(tasks, { ...all, status: 'active', kind: 'all', chip: null })
  expect(pending.map((t) => t.id).sort()).toEqual(['a', 'b', 'c', 'd'])
  const doneToday = filterTasks(tasks, { ...all, status: 'all', kind: 'all', chip: 'todaydone' })
  expect(doneToday.map((t) => t.id)).toEqual(['e'])
  const overdue = filterTasks(tasks, { ...all, status: 'all', kind: 'all', chip: 'overdue' })
  expect(overdue.map((t) => t.id)).toEqual(['b'])
})

test('search covers title, description, notes and tags', () => {
  expect(filterTasks(tasks, { ...all, query: 'овощ' }).map((t) => t.id)).toEqual(['a'])
  expect(filterTasks(tasks, { ...all, query: 'молоко' }).map((t) => t.id)).toEqual(['d'])
  expect(filterTasks(tasks, { ...all, query: 'ДОМ' }).map((t) => t.id)).toEqual(['d'])
  expect(filterTasks(tasks, { ...all, query: 'нет-такого' })).toHaveLength(0)
})

test('new-first is the permanent secondary order inside any sort', () => {
  const sameDate = [
    mk({ id: 'o1', title: 'B', dueDate: '2026-12-07', createdAt: 100 }),
    mk({ id: 'o2', title: 'A', dueDate: '2026-12-07', createdAt: 200 }),
  ]
  expect(filterTasks(sameDate, { ...all, sort: 'date' }).map((t) => t.id)).toEqual(['o2', 'o1'])
  const sameTitle = [
    mk({ id: 't1', title: 'Same', createdAt: 100 }),
    mk({ id: 't2', title: 'Same', createdAt: 200 }),
  ]
  expect(filterTasks(sameTitle, { ...all, sort: 'title' }).map((t) => t.id)).toEqual(['t2', 't1'])
  const samePrio = [
    mk({ id: 'p1', title: 'x', priority: 'high', dueDate: '2026-12-07', createdAt: 100 }),
    mk({ id: 'p2', title: 'y', priority: 'high', dueDate: '2026-12-07', createdAt: 200 }),
  ]
  expect(filterTasks(samePrio, { ...all, sort: 'priority' }).map((t) => t.id)).toEqual(['p2', 'p1'])
})

test('sorting puts important active first, or follows the chosen mode', () => {
  const smart = filterTasks(tasks, { ...all, sort: 'smart' }).map((t) => t.id)
  expect(smart[0]).toBe('a') // important + due today beats everything active
  expect(smart.slice(-2).sort()).toEqual(['e', 'f']) // completed sink to the bottom

  const byDate = filterTasks(tasks, { ...all, sort: 'date' }).map((t) => t.id)
  expect(byDate.slice(0, 2)).toEqual(['b', 'c']) // 12-01 first; 12-07 ties go new-first

  const byPrio = filterTasks(tasks, { ...all, sort: 'priority' }).map((t) => t.id)
  expect(byPrio[0]).toBe('a') // only high priority
})
