import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'

// Regression: ensureSchema must heal databases created before newer columns
// existed. A partial index on a not-yet-migrated column once failed the whole
// schema batch, taking every data route down with a 500 on old databases
// (fresh test databases never caught it).
const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-migrate',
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
        env: { DB: { type: 'd1', name: 'migrate-test' } },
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
    APP_ORIGIN: 'https://migrate.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
  // Tasks table as it looked before priority/effort/…/reminder columns.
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
const call = (
  path: string,
  user?: string,
  method = 'GET',
  body?: unknown,
) =>
  app.request(
    `https://migrate.example.test${path}`,
    {
      method,
      headers: {
        ...(user ? { 'test-user': user } : {}),
        Origin: env.APP_ORIGIN!,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  )

test('old database migrates on first touch and stays usable', async () => {
  const list = await call('/api/tasks', 'alice')
  expect(list.status).toBe(200)
  const created = await call('/api/tasks', 'alice', 'POST', {
    title: 'Новая колонка работает',
    dueDate: '2026-12-20',
    reminderTime: '12:00',
  })
  expect(created.status).toBe(201)
  const reloaded = (await (
    await call('/api/tasks', 'alice')
  ).json()) as { tasks: { reminderTime: string | null }[] }
  expect(reloaded.tasks.map((t) => t.reminderTime)).toEqual(['12:00'])
})
