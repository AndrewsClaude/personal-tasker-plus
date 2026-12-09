import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { isValidFxRate } from '../src/worker/db'

// FX rates live on the server (shared phone/PC).
// RUB is the base: 1 EUR = eurRub RUB, 1 USD = usdRub RUB.
const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-finance-fx',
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
        env: { DB: { type: 'd1', name: 'finance-fx-test' } },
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
    APP_ORIGIN: 'https://finance-fx.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

const app = createApp(async (request) => {
  const sub = request.headers.get('test-user')
  return sub ? { sub } : null
})
const api = (
  path: string,
  user: string | undefined,
  method: string,
  body?: unknown,
) =>
  app.request(`https://finance-fx.example.test${path}`, {
    method,
    headers: {
      ...(user ? { 'test-user': user } : {}),
      Origin: env.APP_ORIGIN!,
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, env)

test('fx rate validator accepts good values and rejects bad ones', () => {
  expect(isValidFxRate(95)).toBe(true)
  expect(isValidFxRate(0.5)).toBe(true)
  expect(isValidFxRate(0)).toBe(false)
  expect(isValidFxRate(-95)).toBe(false)
  expect(isValidFxRate(Number.NaN)).toBe(false)
  expect(isValidFxRate('95')).toBe(false)
  expect(isValidFxRate(null)).toBe(false)
})

test('fx routes need login', async () => {
  expect((await api('/api/finance/fx', undefined, 'GET')).status).toBe(401)
  expect(
    (
      await api('/api/finance/fx', undefined, 'PUT', {
        eurRub: 95,
        usdRub: 90,
      })
    ).status,
  ).toBe(401)
})

test('fx rates reject bad values', async () => {
  for (const body of [
    { eurRub: 0, usdRub: 90 },
    { eurRub: -95, usdRub: 90 },
    { eurRub: 95, usdRub: 0 },
    { eurRub: 95, usdRub: -90 },
    { eurRub: '95', usdRub: 90 },
    { eurRub: 95 },
    {},
  ]) {
    const res = await api('/api/finance/fx', 'alice', 'PUT', body)
    expect(res.status).toBe(400)
  }
})

test('fx rates save, load, and stay per owner', async () => {
  const put = await api('/api/finance/fx', 'alice', 'PUT', {
    eurRub: 95,
    usdRub: 90,
  })
  expect(put.status).toBe(200)
  const saved = (await put.json()) as {
    rates: { eurRub: number; usdRub: number }
  }
  expect(saved.rates.eurRub).toBe(95)
  expect(saved.rates.usdRub).toBe(90)
  const get = await api('/api/finance/fx', 'alice', 'GET')
  expect(get.status).toBe(200)
  expect(((await get.json()) as { rates: { eurRub: number } }).rates.eurRub).toBe(
    95,
  )
  // Bob has no rates and cannot see Alice's.
  const bob = (await (
    await api('/api/finance/fx', 'bob', 'GET')
  ).json()) as { rates: null }
  expect(bob.rates).toBeNull()
})
