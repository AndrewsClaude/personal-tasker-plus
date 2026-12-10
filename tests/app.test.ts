import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import { currentUser, type Env } from '../src/worker/auth'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-db',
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
        env: { DB: { type: 'd1', name: 'notes-test' } },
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
    APP_ORIGIN: 'https://app.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

// This identity seam exists only in the app factory. The Worker entrypoint
// never reads these test headers and always calls the real auth SDK.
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
    `https://app.example.test${path}`,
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

test('unauthenticated data routes refuse access and public assets remain public', async () => {
  for (const [path, method] of [
    ['/api/tasks', 'GET'],
    ['/api/tasks', 'POST'],
    ['/api/tasks/absent', 'PATCH'],
    ['/api/tasks/absent', 'DELETE'],
  ]) {
    const response = await call(path!, undefined, method)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call('/')).text()).toBe('public page')
  expect((await call('/api/health')).status).toBe(200)
})

test('create, edit, complete and delete are isolated by the authenticated owner', async () => {
  const created = await call('/api/tasks', 'alice', 'POST', {
    title: '  Первая цель  ',
    description: 'описание',
    kind: 'goal',
    dueDate: '2026-12-20',
    important: true,
  })
  expect(created.status).toBe(201)
  const { task } = (await created.json()) as {
    task: { id: string; title: string }
  }
  expect(task.title).toBe('Первая цель')
  expect(
    ((await (await call('/api/tasks', 'alice')).json()) as { tasks: unknown[] })
      .tasks,
  ).toHaveLength(1)
  expect(
    ((await (await call('/api/tasks', 'bob')).json()) as { tasks: unknown[] })
      .tasks,
  ).toHaveLength(0)
  expect(
    (
      await call(`/api/tasks/${task.id}`, 'bob', 'PATCH', {
        title: 'Taken over',
      })
    ).status,
  ).toBe(404)
  const updated = await call(`/api/tasks/${task.id}`, 'alice', 'PATCH', {
    title: 'Первая цель',
    completed: true,
  })
  expect(await updated.json()).toMatchObject({
    task: { completed: true },
  })
  // subtask belongs to the same owner
  const sub = await call('/api/tasks', 'alice', 'POST', {
    title: 'подшаг',
    parentId: task.id,
  })
  expect(sub.status).toBe(201)
  expect((await call(`/api/tasks/${task.id}`, 'alice', 'DELETE')).status).toBe(
    200,
  )
  expect(
    ((await (await call('/api/tasks', 'alice')).json()) as { tasks: unknown[] })
      .tasks,
  ).toHaveLength(0)
})

test('rejects foreign and absent origins, malformed input and oversized bodies', async () => {
  expect(
    (
      await call(
        '/api/tasks',
        'alice',
        'POST',
        { title: 'bad' },
        'https://foreign.example',
      )
    ).status,
  ).toBe(403)
  expect(
    (
      await app.request(
        'https://app.example.test/api/tasks',
        { method: 'POST', headers: { 'test-user': 'alice' } },
        env,
      )
    ).status,
  ).toBe(403)
  for (const body of [
    { title: ' ' },
    { title: 1 },
    { title: 'x'.repeat(201) },
    { title: 'hello', dueDate: 'not-a-date' },
    { title: 'hello', kind: 'nope' },
    { title: 'hello', owner_sub: 'bob' },
    [],
    null,
  ]) {
    expect((await call('/api/tasks', 'alice', 'POST', body)).status).toBe(400)
  }
  expect(
    (await call('/api/tasks', 'alice', 'POST', { title: 'x'.repeat(40_000) }))
      .status,
  ).toBe(413)
})

test('rich tasker fields persist, validate and track completion time', async () => {
  const created = await call('/api/tasks', 'carol', 'POST', {
    title: 'Встреча',
    kind: 'event',
    dueDate: '2026-12-10',
    dueTime: '18:00',
    priority: 'high',
    effort: 'hard',
    category: 'work',
    tags: ['созвон', 'важно'],
    notes: '**Повестка**: итоги',
    recurrence: 'weekly',
    reminderTime: '17:30',
    timeStart: '18:00',
    timeEnd: '19:00',
  })
  expect(created.status).toBe(201)
  const { task } = (await created.json()) as {
    task: Record<string, unknown>
  }
  expect(task).toMatchObject({
    priority: 'high',
    effort: 'hard',
    category: 'work',
    tags: ['созвон', 'важно'],
    notes: '**Повестка**: итоги',
    recurrence: 'weekly',
    reminderTime: '17:30',
    timeStart: '18:00',
    timeEnd: '19:00',
    completedAt: null,
  })
  const done = await call(`/api/tasks/${task.id}`, 'carol', 'PATCH', {
    title: 'Встреча',
    completed: true,
  })
  expect(done.status).toBe(200)
  expect(((await done.json()) as { task: { completedAt: number } }).task.completedAt).toBeGreaterThan(0)
  for (const body of [
    { title: 'x', priority: 'urgent' },
    { title: 'x', effort: 'extreme' },
    { title: 'x', category: 'hobby' },
    { title: 'x', tags: ['ok', 1] },
    { title: 'x', tags: Array(11).fill('t') },
    { title: 'x', recurrence: 'sometimes' },
    { title: 'x', reminderTime: '25:00' },
    { title: 'x', notes: 'y'.repeat(5001) },
  ]) {
    expect((await call('/api/tasks', 'carol', 'POST', body)).status).toBe(400)
  }
})

test('time block end cannot be before start', async () => {
  const badPost = await call('/api/tasks', 'erin', 'POST', {
    title: 'Встреча',
    timeStart: '19:00',
    timeEnd: '18:00',
  })
  expect(badPost.status).toBe(400)
  const ok = await call('/api/tasks', 'erin', 'POST', {
    title: 'Встреча',
    timeStart: '18:00',
    timeEnd: '19:00',
  })
  expect(ok.status).toBe(201)
  const id = ((await ok.json()) as { task: { id: string } }).task.id
  // PATCH that would move the start past the stored end is rejected too.
  const badPatch = await call(`/api/tasks/${id}`, 'erin', 'PATCH', {
    title: 'Встреча',
    timeStart: '20:00',
  })
  expect(badPatch.status).toBe(400)
  // Clearing both ends is fine.
  const cleared = await call(`/api/tasks/${id}`, 'erin', 'PATCH', {
    title: 'Встреча',
    timeStart: null,
    timeEnd: null,
  })
  expect(cleared.status).toBe(200)
})

test('a task with open subtasks cannot be marked done', async () => {
  const parent = await call('/api/tasks', 'gail', 'POST', { title: 'Курс' })
  const parentId = ((await parent.json()) as { task: { id: string } }).task.id
  const sub = await call('/api/tasks', 'gail', 'POST', { title: 'Урок', parentId })
  const subId = ((await sub.json()) as { task: { id: string } }).task.id
  const blocked = await call(`/api/tasks/${parentId}`, 'gail', 'PATCH', {
    title: 'Курс',
    completed: true,
  })
  expect(blocked.status).toBe(400)
  const doneSub = await call(`/api/tasks/${subId}`, 'gail', 'PATCH', {
    completed: true,
  })
  expect(doneSub.status).toBe(200)
  const doneParent = await call(`/api/tasks/${parentId}`, 'gail', 'PATCH', {
    title: 'Курс',
    completed: true,
  })
  expect(doneParent.status).toBe(200)
})

test('minimal PATCH keeps fields it was not asked to change', async () => {
  const parent = await call('/api/tasks', 'dave', 'POST', {
    title: 'Родитель',
    description: 'описание',
    kind: 'goal',
    dueDate: '2026-12-20',
    dueTime: '10:00',
    priority: 'high',
    notes: 'не терять',
  })
  const parentId = ((await parent.json()) as { task: { id: string } }).task.id
  const sub = await call('/api/tasks', 'dave', 'POST', {
    title: 'шаг',
    parentId,
  })
  const subId = ((await sub.json()) as { task: { id: string } }).task.id
  // Toggle completion with a truly minimal body: title is not required on PATCH.
  const toggled = await call(`/api/tasks/${subId}`, 'dave', 'PATCH', {
    completed: true,
  })
  expect(toggled.status).toBe(200)
  expect(await toggled.json()).toMatchObject({
    task: { title: 'шаг', completed: true, parentId },
  })
  // Invalid title is still rejected when it IS sent.
  const badTitle = await call(`/api/tasks/${subId}`, 'dave', 'PATCH', {
    title: '  ',
  })
  expect(badTitle.status).toBe(400)
  // Edit title only: date, time, priority and notes must survive.
  const edited = await call(`/api/tasks/${parentId}`, 'dave', 'PATCH', {
    title: 'Родитель!',
  })
  expect(await edited.json()).toMatchObject({
    task: {
      title: 'Родитель!',
      description: 'описание',
      kind: 'goal',
      dueDate: '2026-12-20',
      dueTime: '10:00',
      priority: 'high',
      notes: 'не терять',
    },
  })
  // Explicit null still clears.
  const cleared = await call(`/api/tasks/${parentId}`, 'dave', 'PATCH', {
    title: 'Родитель!',
    dueDate: null,
  })
  expect(await cleared.json()).toMatchObject({ task: { dueDate: null } })
})

test('api errors follow Accept-Language, defaulting to Russian', async () => {
  // No header: Russian (previous behavior preserved).
  expect(
    ((await (await call('/api/tasks')).json()) as { error: string }).error,
  ).toBe('Войдите, чтобы видеть задачи.')
  // Explicit English across auth, validation, missing-task and setup errors.
  expect(
    ((await (await call('/api/tasks', undefined, 'GET', undefined, env.APP_ORIGIN!, 'en-US,en;q=0.9')).json()) as { error: string }).error,
  ).toBe('Sign in to view tasks.')
  expect(
    ((await (await call('/api/tasks', 'erin', 'POST', { title: ' ' }, env.APP_ORIGIN!, 'en')).json()) as { error: string }).error,
  ).toBe('Title must be 1–200 characters.')
  expect(
    ((await (await call('/api/tasks', 'erin', 'POST', { title: 'x', tags: ['ok', 1] }, env.APP_ORIGIN!, 'en')).json()) as { error: string }).error,
  ).toBe('Tags: up to 10, each up to 30 characters.')
  expect(
    ((await (await call('/api/tasks/absent', 'erin', 'PATCH', { title: 'x' }, env.APP_ORIGIN!, 'en')).json()) as { error: string }).error,
  ).toBe('Task not found.')
  const noDb = await app.request(
    'https://app.example.test/api/tasks',
    { headers: { 'test-user': 'erin', 'Accept-Language': 'en' } },
    { ...env, DB: undefined },
  )
  expect(((await noDb.json()) as { error: string }).error).toBe(
    'The app is still being set up. Try again later.',
  )
  // Russian still served on demand.
  expect(
    ((await (await call('/api/tasks', 'erin', 'POST', { title: ' ' }, env.APP_ORIGIN!, 'ru-RU,ru;q=0.9')).json()) as { error: string }).error,
  ).toBe('Название от 1 до 200 символов.')
})

test('missing database reports setup and local preview identity never activates on hosted origins', async () => {
  const noDb = await app.request(
    'https://app.example.test/api/tasks',
    { headers: { 'test-user': 'alice' } },
    { ...env, DB: undefined },
  )
  expect(noDb.status).toBe(503)
  expect(
    await currentUser(new Request('https://app.example.test/'), {} as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {
      APP_ORIGIN: 'https://app.example.test',
    } as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {} as Env),
  ).toMatchObject({ sub: 'local-preview' })
})
