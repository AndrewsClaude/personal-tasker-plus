import { afterAll, beforeAll, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { tickReminders } from '../src/worker/push'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-push',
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
        env: { DB: { type: 'd1', name: 'push-test' } },
      },
    },
  ],
  port: 0,
})
let env: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  })
  const pub = publicKey.export({ format: 'jwk' }) as {
    x: string
    y: string
  }
  const raw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(pub.x, 'base64url'),
    Buffer.from(pub.y, 'base64url'),
  ]).toString('base64url')
  env = {
    DB: db as unknown as D1Database,
    APP_ORIGIN: 'https://push.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
    VAPID_PUBLIC_KEY: raw,
    VAPID_PRIVATE_KEY: JSON.stringify(privateKey.export({ format: 'jwk' })),
    VAPID_SUBJECT: 'https://push.example.test/',
    TICK_TOKEN: 'test-tick-token',
  }
}, 20_000)
afterAll(() => runtime.dispose())

const app = createApp(async (request) => {
  const sub = request.headers.get('test-user')
  return sub ? { sub } : null
})
const call = (
  path: string,
  user?: string,
  method = 'GET',
  body?: unknown,
  origin = env.APP_ORIGIN!,
  lang?: string,
) =>
  app.request(
    `https://push.example.test${path}`,
    {
      method,
      headers: {
        ...(user ? { 'test-user': user } : {}),
        ...(lang ? { 'Accept-Language': lang } : {}),
        Origin: origin,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  )

const SUB = {
  endpoint: 'https://push.example.invalid/sub-1',
  keys: { p256dh: 'p256dh-value', auth: 'auth-value' },
  timezone: 'Europe/Moscow',
}

test('push routes require auth and same origin', async () => {
  for (const [path, method, body] of [
    ['/api/push/vapid-key', 'GET', undefined],
    ['/api/push/subscribe', 'POST', SUB],
    ['/api/push/unsubscribe', 'DELETE', { endpoint: SUB.endpoint }],
    ['/api/push/test', 'POST', undefined],
    ['/api/push/pending', 'GET', undefined],
  ] as const) {
    const response = await call(path, undefined, method, body)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  const csrf = await call(
    '/api/push/subscribe',
    'alice',
    'POST',
    SUB,
    'https://evil.example.test',
  )
  expect(csrf.status).toBe(403)
})

test('vapid key is served to signed-in users', async () => {
  const res = await call('/api/push/vapid-key', 'alice')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ key: env.VAPID_PUBLIC_KEY })
})

test('subscribe validates, stores idempotently; unsubscribe removes', async () => {
  for (const bad of [
    null,
    {},
    { endpoint: 'http://insecure/x', keys: SUB.keys },
    { endpoint: SUB.endpoint, keys: { p256dh: '', auth: 'a' } },
    { endpoint: SUB.endpoint },
  ]) {
    expect((await call('/api/push/subscribe', 'alice', 'POST', bad)).status)
      .toBe(400)
  }
  expect(
    (await call('/api/push/subscribe', 'alice', 'POST', SUB)).status,
  ).toBe(200)
  // idempotent re-subscribe with rotated keys
  const rotated = {
    endpoint: SUB.endpoint,
    keys: { p256dh: 'new-p256dh', auth: 'new-auth' },
  }
  expect(
    (await call('/api/push/subscribe', 'alice', 'POST', rotated)).status,
  ).toBe(200)
  expect(
    (
      await call('/api/push/unsubscribe', 'alice', 'DELETE', {
        endpoint: SUB.endpoint,
      })
    ).status,
  ).toBe(200)
  // unknown endpoint is still ok
  expect(
    (
      await call('/api/push/unsubscribe', 'alice', 'DELETE', {
        endpoint: SUB.endpoint,
      })
    ).status,
  ).toBe(200)
  expect(
    (await call('/api/push/unsubscribe', 'alice', 'DELETE', {})).status,
  ).toBe(400)
  // Unknown time zones fall back to UTC instead of failing.
  expect(
    (
      await call('/api/push/subscribe', 'alice', 'POST', {
        ...SUB,
        timezone: 'Mars/Olympus_Mons',
      })
    ).status,
  ).toBe(200)
  // Leave no subscriptions behind: later tests count exact outcomes.
  expect(
    (
      await call('/api/push/unsubscribe', 'alice', 'DELETE', {
        endpoint: SUB.endpoint,
      })
    ).status,
  ).toBe(200)
})

test('test push reports delivery outcomes; bob never touches alice', async () => {
  // Loopback port 1 refuses instantly: real sender fails fast without
  // depending on how this machine's DNS handles .invalid (hangs here).
  const dead = { ...SUB, endpoint: 'https://127.0.0.1:1/dead' }
  await call('/api/push/subscribe', 'alice', 'POST', dead)
  const res = await call('/api/push/test', 'alice', 'POST')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ sent: 0, failed: 1 })
  const bob = await call('/api/push/test', 'bob', 'POST')
  expect(await bob.json()).toEqual({ sent: 0, failed: 0 })
  await call('/api/push/unsubscribe', 'alice', 'DELETE', {
    endpoint: dead.endpoint,
  })
})

test('external tick endpoint is token-gated and needs no session', async () => {
  const tick = (token?: string) =>
    app.request(`https://push.example.test/api/push/tick`, {
      method: 'POST',
      headers: {
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      },
    }, env)
  expect((await tick()).status).toBe(401)
  expect((await tick('wrong')).status).toBe(401)
  expect((await tick('')).status).toBe(401)
  // A fresh due task is claimed through the token route itself.
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  await call('/api/tasks', 'alice', 'POST', {
    title: 'Тик по токену',
    dueDate: yesterday,
    reminderTime: '23:59',
  })
  const ok = await tick('test-tick-token')
  expect(ok.status).toBe(200)
  expect(await ok.json()).toEqual({ claimed: 1, sent: 0, failed: 0 })
})

test('tick claims due reminders once; pending is per-owner', async () => {
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  const due = await call('/api/tasks', 'alice', 'POST', {
    title: 'Напомни мне',
    dueDate: yesterday,
    reminderTime: '23:59',
  })
  expect(due.status).toBe(201)
  await call('/api/tasks', 'alice', 'POST', {
    title: 'Уже выполнена',
    dueDate: yesterday,
    reminderTime: '23:59',
    completed: true,
  })
  await call('/api/push/subscribe', 'alice', 'POST', SUB)
  const endpoints: string[] = []
  const first = await tickReminders(env, Date.now(), async (sub) => {
    endpoints.push(sub.endpoint)
    return 'sent'
  })
  expect(first).toEqual({ claimed: 1, sent: 1, failed: 0 })
  expect(endpoints).toEqual([SUB.endpoint])
  const second = await tickReminders(env, Date.now(), async () => 'sent')
  expect(second).toEqual({ claimed: 0, sent: 0, failed: 0 })
  await call('/api/push/unsubscribe', 'alice', 'DELETE', {
    endpoint: SUB.endpoint,
  })

  const pending = (await (
    await call('/api/push/pending', 'alice')
  ).json()) as { notifications: { title: string }[] }
  // 'Тик по токену' из предыдущего теста тоже в окне — проверяем вхождение.
  expect(pending.notifications.map((n) => n.title)).toEqual(
    expect.arrayContaining(['Напомни мне']),
  )
  const bobPending = (await (
    await call('/api/push/pending', 'bob')
  ).json()) as { notifications: unknown[] }
  expect(bobPending.notifications).toHaveLength(0)
})

test('tick uses the owner time zone, not server UTC', async () => {
  // Fixed moment: 12:00 UTC = 21:00 in Tokyo. A 20:00 reminder is due
  // in Tokyo but still in the future in UTC.
  const NOW = Date.UTC(2026, 11, 7, 12, 0, 0)
  await call('/api/push/subscribe', 'tz-alice', 'POST', {
    ...SUB,
    endpoint: 'https://push.example.invalid/tz-1',
    timezone: 'Asia/Tokyo',
  })
  for (const user of ['tz-alice', 'tz-bob']) {
    const res = await call('/api/tasks', user, 'POST', {
      title: `Пояс ${user}`,
      dueDate: '2026-12-07',
      reminderTime: '20:00',
    })
    expect(res.status).toBe(201)
  }
  const endpoints: string[] = []
  const report = await tickReminders(env, NOW, async (sub) => {
    endpoints.push(sub.endpoint)
    return 'sent'
  })
  // Only tz-alice: tz-bob has no subscription (UTC) and 20:00 UTC is ahead.
  // (Pending is not asserted here: the fixed tick time is outside the
  // 15-minute pending window built on the real clock.)
  expect(report).toEqual({ claimed: 1, sent: 1, failed: 0 })
  expect(endpoints).toEqual(['https://push.example.invalid/tz-1'])
})
