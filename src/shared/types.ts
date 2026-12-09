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

export type FinanceCurrency = 'RUB' | 'EUR' | 'USD'
export type TransactionType = 'income' | 'expense'
export type MoneyGoalType = 'saving' | 'limit'
export type FinanceCategory =
  | ''
  | 'food'
  | 'transport'
  | 'housing'
  | 'health'
  | 'entertainment'
  | 'shopping'
  | 'salary'
  | 'other'

export type Transaction = {
  id: string
  type: TransactionType
  amount: number
  currency: FinanceCurrency
  category: FinanceCategory
  /** YYYY-MM-DD */
  date: string
  /** up to 500 chars */
  comment: string
  createdAt: number
  updatedAt: number
}

export type Wallet = {
  currency: FinanceCurrency
  baseAmount: number
  updatedAt: number
}

/** FX rates owned by one user. RUB is the base: 1 EUR costs eurRub RUB. */
export type FxRates = {
  eurRub: number
  usdRub: number
  updatedAt: number
}

export type MoneyGoal = {
  id: string
  title: string
  type: MoneyGoalType
  currency: FinanceCurrency
  targetAmount: number
  /** YYYY-MM-DD or null */
  deadline: string | null
  createdAt: number
  updatedAt: number
}

export type MoneyGoalProgress = MoneyGoal & {
  /** 0..1 */
  progress: number
  remaining: number
}

/** `GET /api/finance/summary` response for one currency. */
export type FinanceSummary = {
  currency: FinanceCurrency
  month: string
  base: number
  incomeTotal: number
  expenseTotal: number
  balance: number
  monthIncome: number
  monthExpense: number
  goals: MoneyGoalProgress[]
}

export const FINANCE_CURRENCIES: FinanceCurrency[] = ['RUB', 'EUR', 'USD']
export const TRANSACTION_TYPES: TransactionType[] = ['income', 'expense']
export const MONEY_GOAL_TYPES: MoneyGoalType[] = ['saving', 'limit']
export const FINANCE_CATEGORIES: FinanceCategory[] = [
  '',
  'food',
  'transport',
  'housing',
  'health',
  'entertainment',
  'shopping',
  'salary',
  'other',
]
