export type TaskKind = 'goal' | 'task' | 'event' | 'todo'

export type Priority = 'none' | 'low' | 'medium' | 'high'
export type Effort =
  | 'none'
  | 'trivial'
  | 'easy'
  | 'medium'
  | 'hard'
  | 'intense'
export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
export type Category = '' | 'work' | 'personal' | 'shopping'

export type Task = {
  id: string
  title: string
  description: string
  kind: TaskKind
  /** YYYY-MM-DD or null */
  dueDate: string | null
  /** HH:MM or null */
  dueTime: string | null
  completed: boolean
  important: boolean
  parentId: string | null
  createdAt: number
  updatedAt: number
  priority: Priority
  effort: Effort
  category: Category
  tags: string[]
  /** Markdown notes, up to 5000 chars */
  notes: string
  recurrence: Recurrence
  /** HH:MM or null. Stored only; push delivery comes later. */
  reminderTime: string | null
  /** HH:MM or null — optional time block */
  timeStart: string | null
  /** HH:MM or null — optional time block */
  timeEnd: string | null
  /** Timestamp of completion, for Done Today / streaks */
  completedAt: number | null
}

export type Session = {
  user: { sub: string; name?: string; email?: string } | null
  mode: 'local' | 'freebuff' | 'setup'
  database: boolean
}

export const TASK_KINDS: TaskKind[] = ['goal', 'task', 'event', 'todo']
export const PRIORITIES: Priority[] = ['none', 'low', 'medium', 'high']
export const EFFORTS: Effort[] = [
  'none',
  'trivial',
  'easy',
  'medium',
  'hard',
  'intense',
]
export const RECURRENCES: Recurrence[] = [
  'none',
  'daily',
  'weekly',
  'monthly',
  'yearly',
]
export const CATEGORIES: Category[] = ['', 'work', 'personal', 'shopping']
