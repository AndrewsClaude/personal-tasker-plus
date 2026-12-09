import type {
  Category,
  Effort,
  FinanceCategory,
  FinanceCurrency,
  MoneyGoal,
  MoneyGoalType,
  Priority,
  Recurrence,
  Task,
  TaskKind,
  Transaction,
  TransactionType,
  Wallet,
} from '../shared/types'
import {
  CATEGORIES,
  EFFORTS,
  FINANCE_CATEGORIES,
  FINANCE_CURRENCIES,
  MONEY_GOAL_TYPES,
  PRIORITIES,
  RECURRENCES,
  TASK_KINDS,
  TRANSACTION_TYPES,
} from '../shared/types'

const schema = [
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'task',
    due_date TEXT,
    due_time TEXT,
    completed INTEGER NOT NULL DEFAULT 0,
    important INTEGER NOT NULL DEFAULT 0,
    parent_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    priority TEXT NOT NULL DEFAULT 'none',
    effort TEXT NOT NULL DEFAULT 'none',
    category TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    recurrence TEXT NOT NULL DEFAULT 'none',
    reminder_time TEXT,
    time_start TEXT,
    time_end TEXT,
    completed_at INTEGER,
    reminder_sent_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    owner_sub TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    PRIMARY KEY (owner_sub, endpoint)
  )`,
  `CREATE INDEX IF NOT EXISTS tasks_owner_created ON tasks(owner_sub, created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS tasks_owner_due ON tasks(owner_sub, due_date, completed)`,
  `CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    txn_date TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wallets (
    owner_sub TEXT NOT NULL,
    currency TEXT NOT NULL,
    base_amount REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, currency)
  )`,
  `CREATE TABLE IF NOT EXISTS money_goals (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    type TEXT NOT NULL,
    currency TEXT NOT NULL,
    target_amount REAL NOT NULL,
    deadline TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS transactions_owner_date ON transactions(owner_sub, txn_date DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS goals_owner ON money_goals(owner_sub, created_at DESC, id DESC)`,
]

/** Added after launch; existing databases get them via ALTER TABLE. */
const migrations = [
  `ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'none'`,
  `ALTER TABLE tasks ADD COLUMN effort TEXT NOT NULL DEFAULT 'none'`,
  `ALTER TABLE tasks ADD COLUMN category TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE tasks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE tasks ADD COLUMN notes TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE tasks ADD COLUMN recurrence TEXT NOT NULL DEFAULT 'none'`,
  `ALTER TABLE tasks ADD COLUMN reminder_time TEXT`,
  `ALTER TABLE tasks ADD COLUMN time_start TEXT`,
  `ALTER TABLE tasks ADD COLUMN time_end TEXT`,
  `ALTER TABLE tasks ADD COLUMN completed_at INTEGER`,
  `ALTER TABLE tasks ADD COLUMN reminder_sent_at INTEGER`,
  `ALTER TABLE push_subscriptions ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC'`,
  // Index lives here (not in `schema`): on existing databases the batch runs
  // before the ALTER above, and indexing a not-yet-added column fails the
  // whole batch, taking every data route down with a 500.
  `CREATE INDEX IF NOT EXISTS tasks_due_reminders ON tasks(reminder_sent_at) WHERE reminder_sent_at IS NULL`,
  // Finance tables (Mission 1 Phase 1): CREATE IF NOT EXISTS is idempotent,
  // so old databases without these tables heal via the schema batch above
  // and this migration is a second safety net.
  `CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    txn_date TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wallets (
    owner_sub TEXT NOT NULL,
    currency TEXT NOT NULL,
    base_amount REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_sub, currency)
  )`,
  `CREATE TABLE IF NOT EXISTS money_goals (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    type TEXT NOT NULL,
    currency TEXT NOT NULL,
    target_amount REAL NOT NULL,
    deadline TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS transactions_owner_date ON transactions(owner_sub, txn_date DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS goals_owner ON money_goals(owner_sub, created_at DESC, id DESC)`,
]

const ready = new WeakMap<D1Database, Promise<void>>()
export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = (async () => {
      await db.batch(schema.map((sql) => db.prepare(sql)))
      for (const sql of migrations) {
        try {
          await db.prepare(sql).run()
        } catch (error) {
          // Column already exists on databases created with the new schema.
          if (
            error instanceof Error &&
            /duplicate column name/i.test(error.message)
          )
            continue
          throw error
        }
      }
    })().catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

export type TaskRow = {
  id: string
  title: string
  description: string
  kind: string
  due_date: string | null
  due_time: string | null
  completed: number
  important: number
  parent_id: string | null
  created_at: number
  updated_at: number
  priority: string | null
  effort: string | null
  category: string | null
  tags: string | null
  notes: string | null
  recurrence: string | null
  reminder_time: string | null
  time_start: string | null
  time_end: string | null
  completed_at: number | null
}

const asKind = (value: unknown): TaskKind =>
  typeof value === 'string' &&
  (TASK_KINDS as string[]).includes(value as TaskKind)
    ? (value as TaskKind)
    : 'task'

const asEnum = <T extends string>(
  value: unknown,
  list: readonly T[],
  fallback: T,
): T =>
  typeof value === 'string' && (list as readonly string[]).includes(value)
    ? (value as T)
    : fallback

const asTags = (value: unknown): string[] => {
  if (typeof value !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10)
  } catch {
    return []
  }
}

export const mapTask = (row: TaskRow): Task => ({
  id: row.id,
  title: row.title,
  description: row.description ?? '',
  kind: asKind(row.kind),
  dueDate: row.due_date,
  dueTime: row.due_time,
  completed: row.completed === 1,
  important: row.important === 1,
  parentId: row.parent_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  priority: asEnum<Priority>(row.priority, PRIORITIES, 'none'),
  effort: asEnum<Effort>(row.effort, EFFORTS, 'none'),
  category: asEnum<Category>(row.category, CATEGORIES, ''),
  tags: asTags(row.tags),
  notes: row.notes ?? '',
  recurrence: asEnum<Recurrence>(row.recurrence, RECURRENCES, 'none'),
  reminderTime: row.reminder_time,
  timeStart: row.time_start,
  timeEnd: row.time_end,
  completedAt: row.completed_at,
})

export function isValidDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00`))
  )
}

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function isValidPriority(value: unknown): value is Priority {
  return (
    typeof value === 'string' &&
    (PRIORITIES as readonly string[]).includes(value)
  )
}

export function isValidEffort(value: unknown): value is Effort {
  return (
    typeof value === 'string' && (EFFORTS as readonly string[]).includes(value)
  )
}

export function isValidRecurrence(value: unknown): value is Recurrence {
  return (
    typeof value === 'string' &&
    (RECURRENCES as readonly string[]).includes(value)
  )
}

export function isValidCategory(value: unknown): value is Category {
  return (
    typeof value === 'string' &&
    (CATEGORIES as readonly string[]).includes(value)
  )
}

export function isValidTags(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 10 &&
    value.every(
      (t) => typeof t === 'string' && t.trim().length > 0 && t.length <= 30,
    )
  )
}

export type TransactionRow = {
  id: string
  type: string
  amount: number
  currency: string
  category: string
  txn_date: string
  comment: string | null
  created_at: number
  updated_at: number
}

export type WalletRow = {
  currency: string
  base_amount: number
  updated_at: number
}

export type MoneyGoalRow = {
  id: string
  title: string
  type: string
  currency: string
  target_amount: number
  deadline: string | null
  created_at: number
  updated_at: number
}

export const mapTransaction = (row: TransactionRow): Transaction => ({
  id: row.id,
  type: asEnum<TransactionType>(row.type, TRANSACTION_TYPES, 'expense'),
  amount: row.amount,
  currency: asEnum<FinanceCurrency>(row.currency, FINANCE_CURRENCIES, 'RUB'),
  category: asEnum<FinanceCategory>(row.category, FINANCE_CATEGORIES, ''),
  date: row.txn_date,
  comment: row.comment ?? '',
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const mapWallet = (row: WalletRow): Wallet => ({
  currency: asEnum<FinanceCurrency>(row.currency, FINANCE_CURRENCIES, 'RUB'),
  baseAmount: row.base_amount,
  updatedAt: row.updated_at,
})

export const mapMoneyGoal = (row: MoneyGoalRow): MoneyGoal => ({
  id: row.id,
  title: row.title,
  type: asEnum<MoneyGoalType>(row.type, MONEY_GOAL_TYPES, 'saving'),
  currency: asEnum<FinanceCurrency>(row.currency, FINANCE_CURRENCIES, 'RUB'),
  targetAmount: row.target_amount,
  deadline: row.deadline,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export function isValidFinanceCurrency(
  value: unknown,
): value is FinanceCurrency {
  return (
    typeof value === 'string' &&
    (FINANCE_CURRENCIES as readonly string[]).includes(value)
  )
}

export function isValidTransactionType(
  value: unknown,
): value is TransactionType {
  return (
    typeof value === 'string' &&
    (TRANSACTION_TYPES as readonly string[]).includes(value)
  )
}

export function isValidMoneyGoalType(value: unknown): value is MoneyGoalType {
  return (
    typeof value === 'string' &&
    (MONEY_GOAL_TYPES as readonly string[]).includes(value)
  )
}

export function isValidFinanceAmount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 1_000_000_000_000
  )
}

export function isValidFinanceCategory(
  value: unknown,
): value is FinanceCategory {
  return (
    typeof value === 'string' &&
    (FINANCE_CATEGORIES as readonly string[]).includes(value)
  )
}

export function isValidFinanceComment(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 500
}

export function isValidMoneyGoalTitle(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= 200
  )
}
