import { expect, test } from 'bun:test'
import {
  convertAmount,
  convertTransaction,
  mergeSummaries,
  rubPerUnit,
} from '../src/client/finance'
import type {
  FinanceSummary,
  FxRates,
  Transaction,
} from '../src/shared/types'

const RATES: FxRates = { eurRub: 95, usdRub: 90, updatedAt: 1 }

test('rubPerUnit uses RUB as the base', () => {
  expect(rubPerUnit('RUB', RATES)).toBe(1)
  expect(rubPerUnit('EUR', RATES)).toBe(95)
  expect(rubPerUnit('USD', RATES)).toBe(90)
})

test('convertAmount divides by the target rate', () => {
  // The owner's example: 104 500 RUB at 95 RUB/EUR.
  expect(convertAmount(104500, 'RUB', 'EUR', RATES)).toBe(1100)
  expect(convertAmount(1100, 'EUR', 'RUB', RATES)).toBe(104500)
})

test('convertAmount derives EUR to USD through RUB', () => {
  // 190 EUR * 95 / 90 = 200.56 USD.
  expect(convertAmount(190, 'EUR', 'USD', RATES)).toBe(200.56)
})

test('convertAmount rounds to cents and keeps same currency', () => {
  expect(convertAmount(10.555, 'RUB', 'RUB', RATES)).toBe(10.56)
  expect(convertAmount(100, 'USD', 'USD', RATES)).toBe(100)
})

test('convertTransaction converts amount and retags currency', () => {
  const tx: Transaction = {
    id: 't1',
    type: 'expense',
    amount: 950,
    currency: 'RUB',
    category: 'food',
    date: '2026-12-09',
    comment: 'lunch',
    createdAt: 1,
    updatedAt: 1,
  }
  const out = convertTransaction(tx, 'EUR', RATES)
  expect(out.amount).toBe(10)
  expect(out.currency).toBe('EUR')
  expect(out.id).toBe('t1')
  expect(out.category).toBe('food')
  expect(out.date).toBe('2026-12-09')
  // The source row is untouched.
  expect(tx.amount).toBe(950)
  expect(tx.currency).toBe('RUB')
})

test('mergeSummaries converts every currency into the view', () => {
  const mk = (
    currency: 'RUB' | 'EUR' | 'USD',
    base: number,
    income: number,
    expense: number,
  ): FinanceSummary => ({
    currency,
    month: '2026-12',
    base,
    incomeTotal: income,
    expenseTotal: expense,
    balance: base + income - expense,
    monthIncome: income,
    monthExpense: expense,
    goals: [],
  })
  // The owner's case: everything lives in RUB.
  const merged = mergeSummaries(
    [mk('RUB', 1000, 110000, 6500), mk('EUR', 0, 0, 0), mk('USD', 0, 0, 0)],
    'EUR',
    RATES,
  )
  expect(merged.currency).toBe('EUR')
  expect(merged.base).toBeCloseTo(10.53, 2)
  expect(merged.incomeTotal).toBeCloseTo(1157.89, 2)
  expect(merged.expenseTotal).toBeCloseTo(68.42, 2)
  expect(merged.balance).toBeCloseTo(1100, 2)
})

test('mergeSummaries adds wallets kept in several currencies', () => {
  const mk = (currency: 'RUB' | 'EUR' | 'USD', base: number): FinanceSummary => ({
    currency,
    month: '2026-12',
    base,
    incomeTotal: 0,
    expenseTotal: 0,
    balance: base,
    monthIncome: 0,
    monthExpense: 0,
    goals: [],
  })
  // 950 RUB (= 10 EUR) plus a native 5 EUR wallet.
  const merged = mergeSummaries(
    [mk('RUB', 950), mk('EUR', 5), mk('USD', 0)],
    'EUR',
    RATES,
  )
  expect(merged.base).toBe(15)
  expect(merged.balance).toBe(15)
})
