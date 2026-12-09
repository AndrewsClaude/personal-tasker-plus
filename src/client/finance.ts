import type { Transaction, TransactionType } from '../shared/types'

export type CategoryTotal = { category: string; total: number }
export type MonthTotal = { month: string; income: number; expense: number }

export function sumBy(transactions: Transaction[], type: TransactionType): number {
  let total = 0
  for (const t of transactions) {
    if (t.type === type) total += t.amount
  }
  return total
}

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
