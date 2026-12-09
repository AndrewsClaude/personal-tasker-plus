import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import {
  FINANCE_CATEGORIES,
  FINANCE_CURRENCIES,
  MONEY_GOAL_TYPES,
  TRANSACTION_TYPES,
} from '../src/shared/types'
import {
  isValidFinanceAmount,
  isValidFinanceCategory,
  isValidFinanceCurrency,
  isValidMoneyGoalType,
  isValidTransactionType,
  mapMoneyGoal,
  mapTransaction,
  mapWallet,
} from '../src/worker/db'

// Phase 1: finance schema must heal old databases (no finance tables yet).
const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-finance-migrate',
        compatibilityDate: '2026-11-11',
        manifest: {
          mainModule: 'index.js',
          modules: {
            'index.js': {
              type: 'esm',
              contents:
                'export default { fetch() { return new Response("test") } }',
            },
          },
        },
        env: { DB: { type: 'd1', name: 'finance-migrate-test' } },
      },
    },
  ],
  port: 0,
})
let env: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  env = {
    DB: db as unknown as D1Database,
    APP_ORIGIN: 'https://finance-migrate.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
  // Old tasks table only, no finance tables.
  await db
    .prepare(
      `CREATE TABLE tasks (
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
        updated_at INTEGER NOT NULL
      )`,
    )
    .run()
}, 20_000)
afterAll(() => runtime.dispose())

const app = createApp(async (request) => {
  const sub = request.headers.get('test-user')
  return sub ? { sub } : null
})
const call = (path: string, user?: string) =>
  app.request(
    `https://finance-migrate.example.test${path}`,
    {
      method: 'GET',
      headers: {
        ...(user ? { 'test-user': user } : {}),
        Origin: env.APP_ORIGIN!,
      },
    },
    env,
  )
const api = (
  path: string,
  user: string | undefined,
  method: string,
  body?: unknown,
) =>
  app.request(`https://finance-migrate.example.test${path}`, {
    method,
    headers: {
      ...(user ? { 'test-user': user } : {}),
      Origin: env.APP_ORIGIN!,
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, env)

test('old database gains finance tables on first touch', async () => {
  const list = await call('/api/tasks', 'alice')
  expect(list.status).toBe(200)
  const db = env.DB!
  const tables = await db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('transactions','wallets','money_goals') ORDER BY name`,
    )
    .all<{ name: string }>()
  expect(tables.results.map((t) => t.name)).toEqual([
    'money_goals',
    'transactions',
    'wallets',
  ])
  // Finance tables are writable after migration.
  await db
    .prepare(
      `INSERT INTO wallets (owner_sub, currency, base_amount, updated_at) VALUES (?,?,?,?)`,
    )
    .bind('alice', 'RUB', 1000, Date.now())
    .run()
  const wallet = await db
    .prepare(`SELECT base_amount FROM wallets WHERE owner_sub=? AND currency=?`)
    .bind('alice', 'RUB')
    .first<{ base_amount: number }>()
  expect(wallet?.base_amount).toBe(1000)
})

test('finance enum constants cover RUB/EUR/USD without conversion', () => {
  expect([...FINANCE_CURRENCIES].sort()).toEqual(['EUR', 'RUB', 'USD'])
  expect([...TRANSACTION_TYPES].sort()).toEqual(['expense', 'income'])
  expect([...MONEY_GOAL_TYPES].sort()).toEqual(['limit', 'saving'])
  expect(FINANCE_CATEGORIES.length).toBeGreaterThan(0)
})

test('finance validators accept good values and reject bad ones', () => {
  expect(isValidFinanceCurrency('RUB')).toBe(true)
  expect(isValidFinanceCurrency('USD')).toBe(true)
  expect(isValidFinanceCurrency('EUR')).toBe(true)
  expect(isValidFinanceCurrency('GBP')).toBe(false)
  expect(isValidFinanceCurrency('')).toBe(false)
  expect(isValidTransactionType('income')).toBe(true)
  expect(isValidTransactionType('expense')).toBe(true)
  expect(isValidTransactionType('transfer')).toBe(false)
  expect(isValidMoneyGoalType('saving')).toBe(true)
  expect(isValidMoneyGoalType('limit')).toBe(true)
  expect(isValidMoneyGoalType('dream')).toBe(false)
  expect(isValidFinanceAmount(1500)).toBe(true)
  expect(isValidFinanceAmount(0)).toBe(false)
  expect(isValidFinanceAmount(-5)).toBe(false)
  expect(isValidFinanceAmount(Number.NaN)).toBe(false)
  expect(isValidFinanceCategory(FINANCE_CATEGORIES[0])).toBe(true)
  expect(isValidFinanceCategory('no-such-category-xyz')).toBe(false)
})

test('finance mappers convert rows to typed objects', () => {
  const now = Date.now()
  expect(
    mapTransaction({
      id: 't1',
      type: 'expense',
      amount: 1500,
      currency: 'RUB',
      category: 'food',
      txn_date: '2026-12-01',
      comment: 'Еда',
      created_at: now,
      updated_at: now,
    }),
  ).toEqual({
    id: 't1',
    type: 'expense',
    amount: 1500,
    currency: 'RUB',
    category: 'food',
    date: '2026-12-01',
    comment: 'Еда',
    createdAt: now,
    updatedAt: now,
  })
  expect(
    mapWallet({ currency: 'EUR', base_amount: 20, updated_at: now }),
  ).toEqual({ currency: 'EUR', baseAmount: 20, updatedAt: now })
  expect(
    mapMoneyGoal({
      id: 'g1',
      title: 'Накопить',
      type: 'saving',
      currency: 'RUB',
      target_amount: 50000,
      deadline: null,
      created_at: now,
      updated_at: now,
    }),
  ).toEqual({
    id: 'g1',
    title: 'Накопить',
    type: 'saving',
    currency: 'RUB',
    targetAmount: 50000,
    deadline: null,
    createdAt: now,
    updatedAt: now,
  })
})

// Phase 2: finance API contract.
test('finance routes require auth', async () => {
  expect((await api('/api/finance/transactions?currency=RUB', undefined, 'GET')).status).toBe(401)
  expect((await api('/api/finance/wallets', undefined, 'GET')).status).toBe(401)
  expect((await api('/api/finance/goals', undefined, 'GET')).status).toBe(401)
  expect((await api('/api/finance/summary?currency=RUB', undefined, 'GET')).status).toBe(401)
  expect(
    (
      await api('/api/finance/transactions', undefined, 'POST', {
        type: 'expense',
        amount: 10,
        currency: 'RUB',
        date: '2026-12-01',
      })
    ).status,
  ).toBe(401)
})

test('finance validation rejects bad amounts and currencies', async () => {
  const badAmount = await api('/api/finance/transactions', 'alice', 'POST', {
    type: 'expense',
    amount: -5,
    currency: 'RUB',
    date: '2026-12-09',
  })
  expect(badAmount.status).toBe(400)
  const badCurrency = await api('/api/finance/transactions', 'alice', 'POST', {
    type: 'expense',
    amount: 10,
    currency: 'GBP',
    date: '2026-12-09',
  })
  expect(badCurrency.status).toBe(400)
  const badType = await api('/api/finance/transactions', 'alice', 'POST', {
    type: 'transfer',
    amount: 10,
    currency: 'RUB',
    date: '2026-12-09',
  })
  expect(badType.status).toBe(400)
  const badGoal = await api('/api/finance/goals', 'alice', 'POST', {
    title: 'X',
    type: 'dream',
    currency: 'RUB',
    targetAmount: 100,
  })
  expect(badGoal.status).toBe(400)
  const badTarget = await api('/api/finance/goals', 'alice', 'POST', {
    title: 'X',
    type: 'saving',
    currency: 'RUB',
    targetAmount: 0,
  })
  expect(badTarget.status).toBe(400)
})

test('finance isolation: bob never sees alice records', async () => {
  const created = await api('/api/finance/transactions', 'alice', 'POST', {
    type: 'income',
    amount: 100,
    currency: 'EUR',
    category: 'salary',
    date: '2026-12-02',
    comment: 'alice only',
  })
  expect(created.status).toBe(201)
  const body = (await created.json()) as { transaction: { id: string } }
  const bobPatch = await api(`/api/finance/transactions/${body.transaction.id}`, 'bob', 'PATCH', {
    comment: 'hijack',
  })
  expect(bobPatch.status).toBe(404)
  const bobList = (await (
    await api('/api/finance/transactions?currency=EUR', 'bob', 'GET')
  ).json()) as { transactions: unknown[] }
  expect(bobList.transactions).toEqual([])
})

test('goal patch keeps absent fields and clears an explicit null deadline', async () => {
  const user = 'dave-goal-patch'
  const created = await api('/api/finance/goals', user, 'POST', {
    title: 'Отпуск',
    type: 'saving',
    currency: 'RUB',
    targetAmount: 90000,
    deadline: '2027-06-01',
  })
  expect(created.status).toBe(201)
  const { goal } = (await created.json()) as { goal: { id: string } }
  const patched = await api(`/api/finance/goals/${goal.id}`, user, 'PATCH', {
    deadline: null,
  })
  expect(patched.status).toBe(200)
  const body = (await patched.json()) as {
    goal: { title: string; targetAmount: number; deadline: string | null }
  }
  expect(body.goal.title).toBe('Отпуск')
  expect(body.goal.targetAmount).toBe(90000)
  expect(body.goal.deadline).toBeNull()
})

test('finance balance matches manual calculation per currency', async () => {
  const user = 'carol-balance'
  expect(
    (await api('/api/finance/wallets', user, 'PUT', { currency: 'RUB', baseAmount: 1000 })).status,
  ).toBe(200)
  expect(
    (
      await api('/api/finance/transactions', user, 'POST', {
        type: 'income',
        amount: 100000,
        currency: 'RUB',
        category: 'salary',
        date: '2026-12-05',
      })
    ).status,
  ).toBe(201)
  expect(
    (
      await api('/api/finance/transactions', user, 'POST', {
        type: 'expense',
        amount: 1500,
        currency: 'RUB',
        category: 'food',
        date: '2026-12-06',
      })
    ).status,
  ).toBe(201)
  // Other currency must not leak into RUB balance.
  expect(
    (
      await api('/api/finance/transactions', user, 'POST', {
        type: 'income',
        amount: 50,
        currency: 'EUR',
        category: 'salary',
        date: '2026-12-06',
      })
    ).status,
  ).toBe(201)
  const summary = (await (
    await api('/api/finance/summary?currency=RUB&month=2026-12', user, 'GET')
  ).json()) as {
    base: number
    incomeTotal: number
    expenseTotal: number
    balance: number
    monthIncome: number
    monthExpense: number
  }
  expect(summary.base).toBe(1000)
  expect(summary.incomeTotal).toBe(100000)
  expect(summary.expenseTotal).toBe(1500)
  expect(summary.balance).toBe(1000 + 100000 - 1500)
  expect(summary.monthIncome).toBe(100000)
  expect(summary.monthExpense).toBe(1500)
})

test('finance goals track saving progress and monthly limit', async () => {
  const user = 'dave-goals'
  await api('/api/finance/wallets', user, 'PUT', { currency: 'RUB', baseAmount: 0 })
  await api('/api/finance/transactions', user, 'POST', {
    type: 'income',
    amount: 10000,
    currency: 'RUB',
    category: 'salary',
    date: '2026-12-07',
  })
  await api('/api/finance/transactions', user, 'POST', {
    type: 'expense',
    amount: 5000,
    currency: 'RUB',
    category: 'food',
    date: '2026-12-08',
  })
  const saving = await api('/api/finance/goals', user, 'POST', {
    title: 'Накопить 50000',
    type: 'saving',
    currency: 'RUB',
    targetAmount: 50000,
  })
  expect(saving.status).toBe(201)
  const limit = await api('/api/finance/goals', user, 'POST', {
    title: 'Лимит 20000',
    type: 'limit',
    currency: 'RUB',
    targetAmount: 20000,
  })
  expect(limit.status).toBe(201)
  const summary = (await (
    await api('/api/finance/summary?currency=RUB&month=2026-12', user, 'GET')
  ).json()) as {
    balance: number
    goals: { title: string; progress: number; remaining: number }[]
  }
  expect(summary.balance).toBe(5000)
  const byTitle = new Map(summary.goals.map((g) => [g.title, g]))
  expect(byTitle.get('Лимит 20000')?.remaining).toBe(15000)
  expect(byTitle.get('Накопить 50000')?.progress).toBeCloseTo(0.1, 5)
})
