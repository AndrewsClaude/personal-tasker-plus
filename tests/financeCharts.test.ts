import { expect, test } from 'bun:test'
import {
  groupByCategory,
  groupByMonth,
  lastMonths,
} from '../src/client/finance'
import type { Transaction } from '../src/shared/types'

const tx = (
  overrides: Partial<Transaction> & { id: string },
): Transaction => ({
  type: 'expense',
  amount: 100,
  currency: 'RUB',
  category: 'food',
  date: '2026-12-01',
  comment: '',
  createdAt: 0,
  updatedAt: 0,
  ...overrides,
})

test('groupByCategory totals expenses sorted desc', () => {
  const list = [
    tx({ id: '1', category: 'food', amount: 1500 }),
    tx({ id: '2', category: 'transport', amount: 500 }),
    tx({ id: '3', category: 'food', amount: 500 }),
    tx({ id: '4', type: 'income', category: 'salary', amount: 99999 }),
  ]
  expect(groupByCategory(list)).toEqual([
    { category: 'food', total: 2000 },
    { category: 'transport', total: 500 },
  ])
})

test('groupByMonth fills empty months with zeros', () => {
  const list = [
    tx({ id: '1', date: '2026-10-05', type: 'income', amount: 1000 }),
    tx({ id: '2', date: '2026-12-06', type: 'expense', amount: 1500 }),
  ]
  const months = lastMonths('2026-12', 3)
  expect(months).toEqual(['2026-10', '2026-11', '2026-12'])
  expect(groupByMonth(list, months)).toEqual([
    { month: '2026-10', income: 1000, expense: 0 },
    { month: '2026-11', income: 0, expense: 0 },
    { month: '2026-12', income: 0, expense: 1500 },
  ])
})
