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
