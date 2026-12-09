import type {
  FinanceCurrency,
  FinanceSummary,
  FxRates,
  Transaction,
  TransactionType,
} from '../shared/types'

export type CategoryTotal = { category: string; total: number }

export const round2 = (n: number): number => Math.round(n * 100) / 100

/** RUB is the base: 1 EUR costs eurRub RUB, 1 USD costs usdRub RUB. */
export const rubPerUnit = (currency: FinanceCurrency, rates: FxRates): number =>
  currency === 'RUB' ? 1 : currency === 'EUR' ? rates.eurRub : rates.usdRub

/** Convert an amount between currencies, rounded to cents. Pure display math. */
export function convertAmount(
  amount: number,
  from: FinanceCurrency,
  to: FinanceCurrency,
  rates: FxRates,
): number {
  if (from === to) return round2(amount)
  return round2((amount * rubPerUnit(from, rates)) / rubPerUnit(to, rates))
}

/** A converted copy of a row: same entry, amount in the view currency. */
export function convertTransaction(
  t: Transaction,
  to: FinanceCurrency,
  rates: FxRates,
): Transaction {
  return { ...t, amount: convertAmount(t.amount, t.currency, to, rates), currency: to }
}

/**
 * Merge per-currency summaries into one view: every figure converted to `to.
 * Goals keep their identity; targets convert and progress is recomputed
 * against the merged balance (saving) or merged month expense (limit).
 */
export function mergeSummaries(
  parts: FinanceSummary[],
  to: FinanceCurrency,
  rates: FxRates,
): FinanceSummary {
  const total = (pick: (s: FinanceSummary) => number): number =>
    round2(
      parts.reduce((sum, s) => sum + convertAmount(pick(s), s.currency, to, rates), 0),
    )
  const base = total((s) => s.base)
  const incomeTotal = total((s) => s.incomeTotal)
  const expenseTotal = total((s) => s.expenseTotal)
  const monthIncome = total((s) => s.monthIncome)
  const monthExpense = total((s) => s.monthExpense)
  const balance = round2(base + incomeTotal - expenseTotal)
  const month = parts[0]?.month ?? ''
  return {
    currency: to,
    month,
    base,
    incomeTotal,
    expenseTotal,
    balance,
    monthIncome,
    monthExpense,
    goals: parts.flatMap((s) =>
      s.goals.map((g) => {
        const target = convertAmount(g.targetAmount, g.currency, to, rates)
        const progress =
          target > 0
            ? g.type === 'saving'
              ? Math.min(1, Math.max(0, balance / target))
              : Math.min(1, Math.max(0, monthExpense / target))
            : 0
        const remaining =
          g.type === 'saving'
            ? Math.max(0, round2(target - balance))
            : Math.max(0, round2(target - monthExpense))
        return { ...g, currency: to, targetAmount: target, progress, remaining }
      }),
    ),
  }
}
export type MonthTotal = { month: string; income: number; expense: number }

export function groupByCategory(
  transactions: Transaction[],
  type: TransactionType | 'all' = 'expense',
): CategoryTotal[] {
  const map = new Map<string, number>()
  for (const t of transactions) {
    if (type !== 'all' && t.type !== type) continue
    map.set(t.category || '', (map.get(t.category || '') ?? 0) + t.amount)
  }
  return [...map.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total)
}

export function monthKeyOf(date: string): string {
  return date.slice(0, 7)
}

export function lastMonths(currentMonth: string, n: number): string[] {
  const [y, m] = currentMonth.split('-').map(Number)
  const out: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1)
    const yy = d.getFullYear()
    const mm = `${d.getMonth() + 1}`.padStart(2, '0')
    out.push(`${yy}-${mm}`)
  }
  return out
}

export function groupByMonth(
  transactions: Transaction[],
  months: string[],
): MonthTotal[] {
  const map = new Map<string, MonthTotal>()
  for (const month of months) map.set(month, { month, income: 0, expense: 0 })
  for (const t of transactions) {
    const key = monthKeyOf(t.date)
    const slot = map.get(key)
    if (!slot) continue
    if (t.type === 'income') slot.income += t.amount
    else slot.expense += t.amount
  }
  return months.map((month) => map.get(month)!)
}
