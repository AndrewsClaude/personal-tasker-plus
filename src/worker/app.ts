import { isSameOriginRequest } from '@freebuff/auth'
import type { FreebuffUser } from '@freebuff/auth'
import { Hono, type Handler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { appOrigin, currentUser, isLocalPreview, type Env } from './auth'
import {
  ensureSchema,
  isValidCategory,
  isValidDate,
  isValidEffort,
  isValidFinanceAmount,
  isValidFinanceCategory,
  isValidFinanceComment,
  isValidFinanceCurrency,
  isValidFxRate,
  isValidMoneyGoalTitle,
  isValidMoneyGoalType,
  isValidPriority,
  isValidRecurrence,
  isValidTags,
  isValidTime,
  isValidTransactionType,
  isValidWalletAmount,
  mapFxRates,
  mapMoneyGoal,
  mapTask,
  mapTransaction,
  mapWallet,
  type MoneyGoalRow,
  type FxRateRow,
  type TaskRow,
  type TransactionRow,
  type WalletRow,
} from './db'
import { API_STR, parseApiLang, type ApiStrings } from '../shared/apiErrors'
import {
  FINANCE_CURRENCIES,
  TASK_KINDS,
  type FinanceCurrency,
  type FxRates,
} from '../shared/types'
import {
  deliverToOwner,
  isValidSubscription,
  isValidTimeZone,
  readVapid,
  recentDue,
  sendPush,
  tickReminders,
} from './push'

type AppContext = {
  Bindings: Env
  Variables: { user: FreebuffUser; db: D1Database }
}
type Authenticate = (request: Request, env: Env) => Promise<FreebuffUser | null>

type LangReq = { req: { header: (name: string) => string | undefined } }
const msg = (c: LangReq, key: keyof ApiStrings): string =>
  API_STR[parseApiLang(c.req.header('Accept-Language'))][key]

const FULL_COLUMNS =
  'id, title, description, kind, due_date, due_time, completed, important, parent_id, created_at, updated_at, priority, effort, category, tags, notes, recurrence, reminder_time, time_start, time_end, completed_at'

const isValidMonth = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}$/.test(v)

/** Sums transaction rows grouped by type into income/expense totals. */
const totalsOf = (rows: { type: string; total: number }[]) => {
  let income = 0
  let expense = 0
  for (const row of rows) {
    if (row.type === 'income') income = row.total
    if (row.type === 'expense') expense = row.total
  }
  return { income, expense }
}

/** Tests inject identities; production always uses the Freebuff SDK. */
export function createApp(authenticate: Authenticate = currentUser) {
  const app = new Hono<AppContext>()
  app.get('/api/health', (c) => c.json({ ok: true }))
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 32 * 1024,
      onError: (c) => c.json({ error: msg(c, 'tooLarge') }, 413),
    }),
  )
  app.get('/api/session', async (c) =>
    c.json({
      user: await authenticate(c.req.raw, c.env),
      mode: isLocalPreview(c.req.raw, c.env)
        ? 'local'
        : c.env.FREEBUFF_CLIENT_ID && c.env.APP_ORIGIN
          ? 'freebuff'
          : 'setup',
      database: Boolean(c.env.DB),
    }),
  )

  // Owner-only guard shared by every data route: session, same-origin
  // writes, database present, schema ready.
  const ownerOnly: Handler<AppContext> = async (c, next) => {
    const user = await authenticate(c.req.raw, c.env)
    if (!user) return c.json({ error: msg(c, 'needAuth') }, 401)
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      const origin = appOrigin(c.req.raw, c.env)
      if (!origin || !isSameOriginRequest(c.req.raw, origin))
        return c.json({ error: msg(c, 'csrf') }, 403)
    }
    if (!c.env.DB) return c.json({ error: msg(c, 'noDb') }, 503)
    await ensureSchema(c.env.DB)
    c.set('user', user)
    c.set('db', c.env.DB)
    await next()
  }
  app.use('/api/tasks/*', ownerOnly)

  app.get('/api/tasks', async (c) => {
    const result = await c
      .get('db')
      .prepare(
        `SELECT ${FULL_COLUMNS} FROM tasks WHERE owner_sub = ? ORDER BY completed ASC, due_date IS NULL, due_date ASC, created_at DESC LIMIT 500`,
      )
      .bind(c.get('user').sub)
      .all<TaskRow>()
    // Opportunistic reminder tick: fires while the app is open, so pushes
    // work even where the platform cron is unavailable. Closed-app delivery
    // relies on the scheduled handler in index.ts.
    try {
      c.executionCtx.waitUntil(tickReminders(c.env).catch(() => {}))
    } catch {
      /* app.request() in unit tests has no execution context */
    }
    return c.json({ tasks: result.results.map(mapTask) })
  })

  app.use('/api/push/*', async (c, next) => {
    // The external pinger has no Freebuff session; it authenticates
    // with its own bearer token inside the route.
    if (c.req.path === '/api/push/tick') return next()
    const user = await authenticate(c.req.raw, c.env)
    if (!user) return c.json({ error: msg(c, 'needAuth') }, 401)
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      const origin = appOrigin(c.req.raw, c.env)
      if (!origin || !isSameOriginRequest(c.req.raw, origin))
        return c.json({ error: msg(c, 'csrf') }, 403)
    }
    if (!c.env.DB) return c.json({ error: msg(c, 'noDb') }, 503)
    await ensureSchema(c.env.DB)
    c.set('user', user)
    c.set('db', c.env.DB)
    await next()
  })

  app.get('/api/push/vapid-key', (c) =>
    c.json({ key: c.env.VAPID_PUBLIC_KEY ?? null }),
  )

  // External per-minute pinger (cron-job.org etc.): the Sites deploy
  // pipeline does not wire Cron Triggers (verified 2026-12-07), so this
  // token-gated endpoint drives background reminders with the app closed.
  app.post('/api/push/tick', async (c) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (!c.env.TICK_TOKEN || token.length === 0 || token !== c.env.TICK_TOKEN)
      return c.json({ error: msg(c, 'needAuth') }, 401)
    if (!c.env.DB) return c.json({ error: msg(c, 'noDb') }, 503)
    await ensureSchema(c.env.DB)
    return c.json(await tickReminders(c.env))
  })

  app.post('/api/push/subscribe', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isValidSubscription(body))
      return c.json({ error: msg(c, 'badPushSub') }, 400)
    const tzRaw = (body as { timezone?: unknown }).timezone
    const tz =
      typeof tzRaw === 'string' && isValidTimeZone(tzRaw) ? tzRaw : 'UTC'
    await c
      .get('db')
      .prepare(
        `INSERT INTO push_subscriptions (owner_sub, endpoint, p256dh, auth, created_at, timezone)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (owner_sub, endpoint) DO UPDATE SET
           p256dh = excluded.p256dh, auth = excluded.auth,
           created_at = excluded.created_at, timezone = excluded.timezone`,
      )
      .bind(
        c.get('user').sub,
        body.endpoint,
        body.keys.p256dh,
        body.keys.auth,
        Date.now(),
        tz,
      )
      .run()
    return c.json({ ok: true })
  })

  app.delete('/api/push/unsubscribe', async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      endpoint?: unknown
    } | null
    if (!body || typeof body.endpoint !== 'string')
      return c.json({ error: msg(c, 'badPushSub') }, 400)
    await c
      .get('db')
      .prepare(
        'DELETE FROM push_subscriptions WHERE owner_sub = ? AND endpoint = ?',
      )
      .bind(c.get('user').sub, body.endpoint)
      .run()
    return c.json({ ok: true })
  })

  app.post('/api/push/test', async (c) => {
    const vapid = readVapid(c.env)
    if (!vapid) return c.json({ error: msg(c, 'noPush') }, 503)
    return c.json(
      await deliverToOwner(c.get('db'), c.get('user').sub, vapid, sendPush),
    )
  })

  app.get('/api/push/pending', async (c) => {
    const notifications = await recentDue(c.get('db'), c.get('user').sub)
    return c.json({
      notifications,
      testTitle: msg(c, 'pushTestTitle'),
      testBody: msg(c, 'pushTestBody'),
    })
  })

  const saveTask: Handler<AppContext> = async (c) => {
    const id = c.req.param('id')
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badTask') }, 400)

    const input = body as Record<string, unknown>
    const allowed = new Set([
      'title',
      'description',
      'kind',
      'dueDate',
      'dueTime',
      'completed',
      'important',
      'parentId',
      'priority',
      'effort',
      'category',
      'tags',
      'notes',
      'recurrence',
      'reminderTime',
      'timeStart',
      'timeEnd',
    ])
    if (Object.keys(input).some((key) => !allowed.has(key)))
      return c.json({ error: msg(c, 'badTask') }, 400)

    // Title is required when creating; PATCH is partial and may omit it.
    if (
      (!id && typeof input.title !== 'string') ||
      (input.title !== undefined &&
        (typeof input.title !== 'string' ||
          !input.title.trim() ||
          input.title.trim().length > 200))
    )
      return c.json({ error: msg(c, 'badTitle') }, 400)
    if (
      input.description !== undefined &&
      (typeof input.description !== 'string' || input.description.length > 2000)
    )
      return c.json({ error: msg(c, 'badDesc') }, 400)
    if (input.kind !== undefined && !TASK_KINDS.includes(input.kind as never))
      return c.json({ error: msg(c, 'badKind') }, 400)
    if (
      input.dueDate !== undefined &&
      input.dueDate !== null &&
      !isValidDate(input.dueDate)
    )
      return c.json({ error: msg(c, 'badDate') }, 400)
    if (
      input.dueTime !== undefined &&
      input.dueTime !== null &&
      input.dueTime !== '' &&
      !isValidTime(input.dueTime)
    )
      return c.json({ error: msg(c, 'badTime') }, 400)
    if (
      input.completed !== undefined &&
      typeof input.completed !== 'boolean'
    )
      return c.json({ error: msg(c, 'badTask') }, 400)
    if (
      input.important !== undefined &&
      typeof input.important !== 'boolean'
    )
      return c.json({ error: msg(c, 'badTask') }, 400)
    if (
      input.parentId !== undefined &&
      input.parentId !== null &&
      typeof input.parentId !== 'string'
    )
      return c.json({ error: msg(c, 'badSubtask') }, 400)
    if (
      input.priority !== undefined &&
      !isValidPriority(input.priority)
    )
      return c.json({ error: msg(c, 'badPriority') }, 400)
    if (input.effort !== undefined && !isValidEffort(input.effort))
      return c.json({ error: msg(c, 'badEffort') }, 400)
    if (
      input.category !== undefined &&
      !isValidCategory(input.category)
    )
      return c.json({ error: msg(c, 'badCategory') }, 400)
    if (input.tags !== undefined && !isValidTags(input.tags))
      return c.json({ error: msg(c, 'badTags') }, 400)
    if (
      input.notes !== undefined &&
      (typeof input.notes !== 'string' || input.notes.length > 5000)
    )
      return c.json({ error: msg(c, 'badNotes') }, 400)
    if (
      input.recurrence !== undefined &&
      !isValidRecurrence(input.recurrence)
    )
      return c.json({ error: msg(c, 'badRecurrence') }, 400)
    for (const key of ['reminderTime', 'timeStart', 'timeEnd'] as const) {
      const value = input[key]
      if (
        value !== undefined &&
        value !== null &&
        value !== '' &&
        !isValidTime(value)
      )
        return c.json({ error: msg(c, 'badTime') }, 400)
    }

    const title =
      typeof input.title === 'string' ? input.title.trim() : undefined
    const description =
      typeof input.description === 'string' ? input.description.trim() : ''
    const kind =
      typeof input.kind === 'string' && TASK_KINDS.includes(input.kind as never)
        ? input.kind
        : 'task'
    const dueDate =
      input.dueDate === undefined ? undefined : (input.dueDate as string | null)
    const dueTime =
      input.dueTime === undefined || input.dueTime === ''
        ? null
        : (input.dueTime as string | null)
    const priority =
      input.priority === undefined
        ? undefined
        : (input.priority as string)
    const effort =
      input.effort === undefined ? undefined : (input.effort as string)
    const category =
      input.category === undefined
        ? undefined
        : (input.category as string)
    const tags =
      input.tags === undefined
        ? undefined
        : JSON.stringify(
            (input.tags as string[]).map((t) => t.trim()).filter(Boolean),
          )
    const notes =
      input.notes === undefined
        ? undefined
        : (input.notes as string)
    const recurrence =
      input.recurrence === undefined
        ? undefined
        : (input.recurrence as string)
    const optTime = (key: 'reminderTime' | 'timeStart' | 'timeEnd') =>
      input[key] === undefined || input[key] === ''
        ? undefined
        : (input[key] as string | null)
    const reminderTime = optTime('reminderTime')
    const timeStart = optTime('timeStart')
    const timeEnd = optTime('timeEnd')
    const now = Date.now()
    const db = c.get('db')
    const owner = c.get('user').sub

    if (id) {
      const existing = await db
        .prepare(
          'SELECT title, description, kind, completed, completed_at, due_date, due_time, important, parent_id, priority, effort, category, tags, notes, recurrence, reminder_time, time_start, time_end FROM tasks WHERE id = ? AND owner_sub = ?',
        )
        .bind(id, owner)
        .first<{
          title: string
          description: string
          kind: string
          completed: number
          completed_at: number | null
          due_date: string | null
          due_time: string | null
          important: number
          parent_id: string | null
          priority: string
          effort: string
          category: string
          tags: string
          notes: string
          recurrence: string
          reminder_time: string | null
          time_start: string | null
          time_end: string | null
        }>()
      if (!existing) return c.json({ error: msg(c, 'notFound') }, 404)
      // Partial update: absent fields keep their values, explicit null clears.
      const completed =
        input.completed === undefined
          ? existing.completed
          : input.completed
            ? 1
            : 0
      // completed_at tracks the latest completion, for Done Today and streaks.
      const completedAt =
        input.completed === undefined
          ? existing.completed_at
          : input.completed
            ? now
            : null
      const keepDueDate =
        input.dueDate === undefined
          ? existing.due_date
          : (input.dueDate as string | null)
      const keepDueTime =
        input.dueTime === undefined || input.dueTime === ''
          ? (input.dueTime === undefined ? existing.due_time : null)
          : (input.dueTime as string)
      const keepImportant =
        input.important === undefined
          ? existing.important
          : input.important
            ? 1
            : 0
      const keepParentId =
        input.parentId === undefined
          ? existing.parent_id
          : ((input.parentId ?? null) as string | null)
      const row = await db
        .prepare(
          `UPDATE tasks SET
            title = COALESCE(?, title),
            description = COALESCE(?, description),
            kind = COALESCE(?, kind),
            due_date = ?,
            due_time = ?,
            completed = ?,
            important = ?,
            parent_id = ?,
            priority = ?,
            effort = ?,
            category = ?,
            tags = ?,
            notes = ?,
            recurrence = ?,
            reminder_time = ?,
            time_start = ?,
            time_end = ?,
            completed_at = ?,
            updated_at = ?
          WHERE id = ? AND owner_sub = ?
          RETURNING ${FULL_COLUMNS}`,
        )
        .bind(
          input.title === undefined ? existing.title : title,
          input.description === undefined ? existing.description : description,
          input.kind === undefined ? existing.kind : kind,
          keepDueDate,
          keepDueTime,
          completed,
          keepImportant,
          keepParentId,
          input.priority === undefined ? existing.priority : priority,
          input.effort === undefined ? existing.effort : effort,
          input.category === undefined ? existing.category : category,
          input.tags === undefined ? existing.tags : tags,
          input.notes === undefined ? existing.notes : notes,
          input.recurrence === undefined ? existing.recurrence : recurrence,
          input.reminderTime === undefined ? existing.reminder_time : reminderTime,
          input.timeStart === undefined ? existing.time_start : timeStart,
          input.timeEnd === undefined ? existing.time_end : timeEnd,
          completedAt,
          now,
          id,
          owner,
        )
        .first<TaskRow>()
      if (!row) return c.json({ error: msg(c, 'notFound') }, 404)
      return c.json({ task: mapTask(row) })
    }

    if (input.parentId) {
      const parent = await db
        .prepare('SELECT id FROM tasks WHERE id = ? AND owner_sub = ?')
        .bind(input.parentId, owner)
        .first()
      if (!parent) return c.json({ error: msg(c, 'noParent') }, 400)
    }
    const completed = input.completed === true
    const task = {
      id: crypto.randomUUID(),
      title,
      description,
      kind,
      dueDate: (dueDate ?? null) as string | null,
      dueTime: (dueTime ?? null) as string | null,
      completed,
      important: input.important === true,
      parentId: (input.parentId ?? null) as string | null,
      priority: (priority ?? 'none') as string,
      effort: (effort ?? 'none') as string,
      category: (category ?? '') as string,
      tags: (tags ?? '[]') as string,
      notes: (notes ?? '') as string,
      recurrence: (recurrence ?? 'none') as string,
      reminderTime: (reminderTime ?? null) as string | null,
      timeStart: (timeStart ?? null) as string | null,
      timeEnd: (timeEnd ?? null) as string | null,
      completedAt: (completed ? now : null) as number | null,
    }
    await db
      .prepare(
        'INSERT INTO tasks (id, owner_sub, title, description, kind, due_date, due_time, completed, important, parent_id, created_at, updated_at, priority, effort, category, tags, notes, recurrence, reminder_time, time_start, time_end, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        task.id,
        owner,
        task.title,
        task.description,
        task.kind,
        task.dueDate,
        task.dueTime,
        task.completed ? 1 : 0,
        task.important ? 1 : 0,
        task.parentId,
        now,
        now,
        task.priority,
        task.effort,
        task.category,
        task.tags,
        task.notes,
        task.recurrence,
        task.reminderTime,
        task.timeStart,
        task.timeEnd,
        task.completedAt,
      )
      .run()
    return c.json(
      {
        task: {
          ...task,
          tags: JSON.parse(task.tags) as string[],
          createdAt: now,
          updatedAt: now,
        },
      },
      201,
    )
  }
  app.post('/api/tasks', saveTask)
  app.patch('/api/tasks/:id', saveTask)

  app.delete('/api/tasks/:id', async (c) => {
    const id = c.req.param('id')
    const owner = c.get('user').sub
    await c
      .get('db')
      .prepare('DELETE FROM tasks WHERE (id = ? OR parent_id = ?) AND owner_sub = ?')
      .bind(id, id, owner)
      .run()
    return c.json({ ok: true })
  })

  app.use('/api/finance/*', ownerOnly)

  const TXN_COLUMNS =
    'id, type, amount, currency, category, txn_date, comment, created_at, updated_at'
  const GOAL_COLUMNS =
    'id, title, type, currency, target_amount, deadline, created_at, updated_at'

  app.get('/api/finance/transactions', async (c) => {
    const owner = c.get('user').sub
    const currency = c.req.query('currency')
    const month = c.req.query('month')
    const type = c.req.query('type')
    const category = c.req.query('category')
    if (currency !== undefined && currency !== '' && !isValidFinanceCurrency(currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    if (month !== undefined && month !== '' && !isValidMonth(month))
      return c.json({ error: msg(c, 'badDate') }, 400)
    if (type !== undefined && type !== '' && !isValidTransactionType(type))
      return c.json({ error: msg(c, 'badTxnType') }, 400)
    if (
      category !== undefined &&
      category !== '' &&
      !isValidFinanceCategory(category)
    )
      return c.json({ error: msg(c, 'badFinanceCategory') }, 400)
    let sql = `SELECT ${TXN_COLUMNS} FROM transactions WHERE owner_sub = ?`
    const args: (string | number)[] = [owner]
    if (currency) {
      sql += ' AND currency = ?'
      args.push(currency)
    }
    if (month) {
      sql += ' AND substr(txn_date, 1, 7) = ?'
      args.push(month)
    }
    if (type) {
      sql += ' AND type = ?'
      args.push(type)
    }
    if (category) {
      sql += ' AND category = ?'
      args.push(category)
    }
    sql += ' ORDER BY txn_date DESC, created_at DESC, id DESC LIMIT 500'
    const result = await c
      .get('db')
      .prepare(sql)
      .bind(...args)
      .all<TransactionRow>()
    return c.json({ transactions: result.results.map(mapTransaction) })
  })

  app.post('/api/finance/transactions', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badTask') }, 400)
    const input = body as Record<string, unknown>
    if (!isValidTransactionType(input.type))
      return c.json({ error: msg(c, 'badTxnType') }, 400)
    if (!isValidFinanceAmount(input.amount))
      return c.json({ error: msg(c, 'badAmount') }, 400)
    if (!isValidFinanceCurrency(input.currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    const category = input.category === undefined ? '' : input.category
    if (!isValidFinanceCategory(category))
      return c.json({ error: msg(c, 'badFinanceCategory') }, 400)
    if (!isValidDate(input.date))
      return c.json({ error: msg(c, 'badDate') }, 400)
    const comment = input.comment === undefined ? '' : input.comment
    if (!isValidFinanceComment(comment))
      return c.json({ error: msg(c, 'badComment') }, 400)
    const now = Date.now()
    const id = crypto.randomUUID()
    await c
      .get('db')
      .prepare(
        `INSERT INTO transactions (id, owner_sub, type, amount, currency, category, txn_date, comment, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        c.get('user').sub,
        input.type as string,
        input.amount as number,
        input.currency as string,
        category as string,
        input.date as string,
        comment as string,
        now,
        now,
      )
      .run()
    const row = await c
      .get('db')
      .prepare(`SELECT ${TXN_COLUMNS} FROM transactions WHERE id = ? AND owner_sub = ?`)
      .bind(id, c.get('user').sub)
      .first<TransactionRow>()
    return c.json({ transaction: row ? mapTransaction(row) : null }, 201)
  })

  app.patch('/api/finance/transactions/:id', async (c) => {
    const id = c.req.param('id')
    const owner = c.get('user').sub
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badTask') }, 400)
    const input = body as Record<string, unknown>
    if (input.type !== undefined && !isValidTransactionType(input.type))
      return c.json({ error: msg(c, 'badTxnType') }, 400)
    if (input.amount !== undefined && !isValidFinanceAmount(input.amount))
      return c.json({ error: msg(c, 'badAmount') }, 400)
    if (input.currency !== undefined && !isValidFinanceCurrency(input.currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    if (input.category !== undefined && !isValidFinanceCategory(input.category))
      return c.json({ error: msg(c, 'badFinanceCategory') }, 400)
    if (input.date !== undefined && !isValidDate(input.date))
      return c.json({ error: msg(c, 'badDate') }, 400)
    if (input.comment !== undefined && !isValidFinanceComment(input.comment))
      return c.json({ error: msg(c, 'badComment') }, 400)
    // COALESCE keeps the old value for absent fields; RETURNING yields no row
    // when the id is missing or belongs to someone else.
    const now = Date.now()
    const row = await c
      .get('db')
      .prepare(
        `UPDATE transactions SET
          type = COALESCE(?, type),
          amount = COALESCE(?, amount),
          currency = COALESCE(?, currency),
          category = COALESCE(?, category),
          txn_date = COALESCE(?, txn_date),
          comment = COALESCE(?, comment),
          updated_at = ?
         WHERE id = ? AND owner_sub = ?
         RETURNING ${TXN_COLUMNS}`,
      )
      .bind(
        (input.type as string | undefined) ?? null,
        (input.amount as number | undefined) ?? null,
        (input.currency as string | undefined) ?? null,
        (input.category as string | undefined) ?? null,
        (input.date as string | undefined) ?? null,
        (input.comment as string | undefined) ?? null,
        now,
        id,
        owner,
      )
      .first<TransactionRow>()
    if (!row) return c.json({ error: msg(c, 'notFound') }, 404)
    return c.json({ transaction: mapTransaction(row) })
  })

  app.delete('/api/finance/transactions/:id', async (c) => {
    const id = c.req.param('id')
    await c
      .get('db')
      .prepare('DELETE FROM transactions WHERE id = ? AND owner_sub = ?')
      .bind(id, c.get('user').sub)
      .run()
    return c.json({ ok: true })
  })

  app.get('/api/finance/wallets', async (c) => {
    const owner = c.get('user').sub
    const result = await c
      .get('db')
      .prepare('SELECT currency, base_amount, updated_at FROM wallets WHERE owner_sub = ?')
      .bind(owner)
      .all<WalletRow>()
    const byCurrency = new Map(result.results.map((r) => [r.currency, r]))
    const now = Date.now()
    const wallets = FINANCE_CURRENCIES.map((currency: FinanceCurrency) => {
      const found = byCurrency.get(currency)
      return found
        ? mapWallet(found)
        : { currency, baseAmount: 0, updatedAt: now }
    })
    return c.json({ wallets })
  })

  app.put('/api/finance/wallets', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badWallet') }, 400)
    const input = body as Record<string, unknown>
    if (!isValidFinanceCurrency(input.currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    const baseAmount = input.baseAmount
    if (!isValidWalletAmount(baseAmount))
      return c.json({ error: msg(c, 'badWallet') }, 400)
    const now = Date.now()
    await c
      .get('db')
      .prepare(
        `INSERT INTO wallets (owner_sub, currency, base_amount, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (owner_sub, currency) DO UPDATE SET base_amount = excluded.base_amount, updated_at = excluded.updated_at`,
      )
      .bind(c.get('user').sub, input.currency as string, baseAmount, now)
      .run()
    return c.json({
      wallet: {
        currency: input.currency as FinanceCurrency,
        baseAmount: baseAmount as number,
        updatedAt: now,
      },
    })
  })

  app.get('/api/finance/goals', async (c) => {
    const owner = c.get('user').sub
    const currency = c.req.query('currency')
    if (currency !== undefined && currency !== '' && !isValidFinanceCurrency(currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    let sql = `SELECT ${GOAL_COLUMNS} FROM money_goals WHERE owner_sub = ?`
    const args: string[] = [owner]
    if (currency) {
      sql += ' AND currency = ?'
      args.push(currency)
    }
    sql += ' ORDER BY created_at DESC, id DESC LIMIT 500'
    const result = await c
      .get('db')
      .prepare(sql)
      .bind(...args)
      .all<MoneyGoalRow>()
    return c.json({ goals: result.results.map(mapMoneyGoal) })
  })

  app.post('/api/finance/goals', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badTask') }, 400)
    const input = body as Record<string, unknown>
    if (!isValidMoneyGoalTitle(input.title))
      return c.json({ error: msg(c, 'badTitle') }, 400)
    if (!isValidMoneyGoalType(input.type))
      return c.json({ error: msg(c, 'badGoalType') }, 400)
    if (!isValidFinanceCurrency(input.currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    if (!isValidFinanceAmount(input.targetAmount))
      return c.json({ error: msg(c, 'badTarget') }, 400)
    if (
      input.deadline !== undefined &&
      input.deadline !== null &&
      !isValidDate(input.deadline)
    )
      return c.json({ error: msg(c, 'badDate') }, 400)
    const now = Date.now()
    const id = crypto.randomUUID()
    const title = (input.title as string).trim()
    const deadline = (input.deadline as string | null | undefined) ?? null
    await c
      .get('db')
      .prepare(
        `INSERT INTO money_goals (id, owner_sub, title, type, currency, target_amount, deadline, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        c.get('user').sub,
        title,
        input.type as string,
        input.currency as string,
        input.targetAmount as number,
        deadline,
        now,
        now,
      )
      .run()
    const row = await c
      .get('db')
      .prepare(`SELECT ${GOAL_COLUMNS} FROM money_goals WHERE id = ? AND owner_sub = ?`)
      .bind(id, c.get('user').sub)
      .first<MoneyGoalRow>()
    return c.json({ goal: row ? mapMoneyGoal(row) : null }, 201)
  })

  app.patch('/api/finance/goals/:id', async (c) => {
    const id = c.req.param('id')
    const owner = c.get('user').sub
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badTask') }, 400)
    const input = body as Record<string, unknown>
    if (input.title !== undefined && !isValidMoneyGoalTitle(input.title))
      return c.json({ error: msg(c, 'badTitle') }, 400)
    if (input.type !== undefined && !isValidMoneyGoalType(input.type))
      return c.json({ error: msg(c, 'badGoalType') }, 400)
    if (input.currency !== undefined && !isValidFinanceCurrency(input.currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    if (input.targetAmount !== undefined && !isValidFinanceAmount(input.targetAmount))
      return c.json({ error: msg(c, 'badTarget') }, 400)
    if (
      input.deadline !== undefined &&
      input.deadline !== null &&
      !isValidDate(input.deadline)
    )
      return c.json({ error: msg(c, 'badDate') }, 400)
    // Absent fields keep their value; an explicit null deadline clears it.
    const now = Date.now()
    const row = await c
      .get('db')
      .prepare(
        `UPDATE money_goals SET
          title = COALESCE(?, title),
          type = COALESCE(?, type),
          currency = COALESCE(?, currency),
          target_amount = COALESCE(?, target_amount),
          deadline = CASE WHEN ? = 1 THEN ? ELSE deadline END,
          updated_at = ?
         WHERE id = ? AND owner_sub = ?
         RETURNING ${GOAL_COLUMNS}`,
      )
      .bind(
        input.title === undefined ? null : (input.title as string).trim(),
        (input.type as string | undefined) ?? null,
        (input.currency as string | undefined) ?? null,
        (input.targetAmount as number | undefined) ?? null,
        input.deadline === undefined ? 0 : 1,
        (input.deadline as string | null | undefined) ?? null,
        now,
        id,
        owner,
      )
      .first<MoneyGoalRow>()
    if (!row) return c.json({ error: msg(c, 'notFound') }, 404)
    return c.json({ goal: mapMoneyGoal(row) })
  })

  app.delete('/api/finance/goals/:id', async (c) => {
    await c
      .get('db')
      .prepare('DELETE FROM money_goals WHERE id = ? AND owner_sub = ?')
      .bind(c.req.param('id'), c.get('user').sub)
      .run()
    return c.json({ ok: true })
  })

  app.get('/api/finance/summary', async (c) => {
    const owner = c.get('user').sub
    const currency = c.req.query('currency') ?? ''
    if (!isValidFinanceCurrency(currency))
      return c.json({ error: msg(c, 'badCurrency') }, 400)
    const month = c.req.query('month')
    const currentMonth = new Date().toISOString().slice(0, 7)
    const useMonth = month && month !== '' ? month : currentMonth
    if (!isValidMonth(useMonth)) return c.json({ error: msg(c, 'badDate') }, 400)
    const db = c.get('db')
    const wallet = await db
      .prepare('SELECT base_amount FROM wallets WHERE owner_sub = ? AND currency = ?')
      .bind(owner, currency)
      .first<{ base_amount: number }>()
    const base = wallet?.base_amount ?? 0
    const totals = await db
      .prepare(
        `SELECT type, COALESCE(SUM(amount), 0) AS total FROM transactions
         WHERE owner_sub = ? AND currency = ? GROUP BY type`,
      )
      .bind(owner, currency)
      .all<{ type: string; total: number }>()
    const { income: incomeTotal, expense: expenseTotal } = totalsOf(
      totals.results,
    )
    const monthTotals = await db
      .prepare(
        `SELECT type, COALESCE(SUM(amount), 0) AS total FROM transactions
         WHERE owner_sub = ? AND currency = ? AND substr(txn_date, 1, 7) = ? GROUP BY type`,
      )
      .bind(owner, currency, useMonth)
      .all<{ type: string; total: number }>()
    const { income: monthIncome, expense: monthExpense } = totalsOf(
      monthTotals.results,
    )
    const balance = base + incomeTotal - expenseTotal
    const goalsResult = await db
      .prepare(`SELECT ${GOAL_COLUMNS} FROM money_goals WHERE owner_sub = ? AND currency = ? ORDER BY created_at DESC LIMIT 500`)
      .bind(owner, currency)
      .all<MoneyGoalRow>()
    const goals = goalsResult.results.map((g) => {
      const goal = mapMoneyGoal(g)
      if (goal.type === 'saving') {
        const progress =
          goal.targetAmount > 0
            ? Math.min(1, Math.max(0, balance / goal.targetAmount))
            : 0
        return { ...goal, progress, remaining: Math.max(0, goal.targetAmount - balance) }
      }
      const remaining = Math.max(0, goal.targetAmount - monthExpense)
      const progress =
        goal.targetAmount > 0
          ? Math.min(1, Math.max(0, monthExpense / goal.targetAmount))
          : 0
      return { ...goal, progress, remaining }
    })
    return c.json({
      currency,
      month: useMonth,
      base,
      incomeTotal,
      expenseTotal,
      balance,
      monthIncome,
      monthExpense,
      goals,
    })
  })

  const rubPer = (currency: FinanceCurrency, rates: FxRates): number =>
    currency === 'RUB' ? 1 : currency === 'EUR' ? rates.eurRub : rates.usdRub

  app.get('/api/finance/fx', async (c) => {
    const row = await c
      .get('db')
      .prepare('SELECT eur_rub, usd_rub, updated_at FROM fx_rates WHERE owner_sub = ?')
      .bind(c.get('user').sub)
      .first<FxRateRow>()
    return c.json({ rates: row ? mapFxRates(row) : null })
  })

  app.put('/api/finance/fx', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badFxRate') }, 400)
    const input = body as Record<string, unknown>
    if (!isValidFxRate(input.eurRub) || !isValidFxRate(input.usdRub))
      return c.json({ error: msg(c, 'badFxRate') }, 400)
    const now = Date.now()
    await c
      .get('db')
      .prepare(
        `INSERT INTO fx_rates (owner_sub, eur_rub, usd_rub, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (owner_sub) DO UPDATE SET eur_rub = excluded.eur_rub, usd_rub = excluded.usd_rub, updated_at = excluded.updated_at`,
      )
      .bind(c.get('user').sub, input.eurRub as number, input.usdRub as number, now)
      .run()
    return c.json({
      rates: {
        eurRub: input.eurRub as number,
        usdRub: input.usdRub as number,
        updatedAt: now,
      },
    })
  })

  app.post('/api/finance/convert', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: msg(c, 'badConvert') }, 400)
    const input = body as Record<string, unknown>
    if (!isValidFinanceCurrency(input.from) || !isValidFinanceCurrency(input.to))
      return c.json({ error: msg(c, 'badConvert') }, 400)
    if (input.from === input.to)
      return c.json({ error: msg(c, 'badConvert') }, 400)
    const ratesRow = await c
      .get('db')
      .prepare('SELECT eur_rub, usd_rub, updated_at FROM fx_rates WHERE owner_sub = ?')
      .bind(c.get('user').sub)
      .first<FxRateRow>()
    if (!ratesRow) return c.json({ error: msg(c, 'noFxRates') }, 400)
    const rates = mapFxRates(ratesRow)
    const factor =
      rubPer(input.from as FinanceCurrency, rates) /
      rubPer(input.to as FinanceCurrency, rates)
    const db = c.get('db')
    const now = Date.now()
    const srcWallet = await db
      .prepare('SELECT base_amount FROM wallets WHERE owner_sub = ? AND currency = ?')
      .bind(c.get('user').sub, input.from as string)
      .first<{ base_amount: number }>()
    // Wallets are keyed by (owner, currency): the converted money moves to
    // the target wallet, adding to it when one already exists.
    const movedBase =
      srcWallet === null
        ? null
        : Math.round(srcWallet.base_amount * factor * 100) / 100
    const statements = [
      db
        .prepare(
          `UPDATE transactions SET amount = ROUND(amount * ?, 2), currency = ?, updated_at = ?
           WHERE owner_sub = ? AND currency = ?`,
        )
        .bind(factor, input.to as string, now, c.get('user').sub, input.from as string),
      db
        .prepare(
          `UPDATE money_goals SET target_amount = ROUND(target_amount * ?, 2), currency = ?, updated_at = ?
           WHERE owner_sub = ? AND currency = ?`,
        )
        .bind(factor, input.to as string, now, c.get('user').sub, input.from as string),
    ]
    if (movedBase !== null) {
      statements.push(
        db
          .prepare(
            `INSERT INTO wallets (owner_sub, currency, base_amount, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (owner_sub, currency) DO UPDATE SET
               base_amount = wallets.base_amount + excluded.base_amount,
               updated_at = excluded.updated_at`,
          )
          .bind(c.get('user').sub, input.to as string, movedBase, now),
        db
          .prepare('DELETE FROM wallets WHERE owner_sub = ? AND currency = ?')
          .bind(c.get('user').sub, input.from as string),
      )
    }
    const [txn, goals] = await db.batch(statements)
    return c.json({
      converted: {
        transactions: txn.meta.changes,
        wallets: movedBase === null ? 0 : 1,
        goals: goals.meta.changes,
      },
    })
  })

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError((_error, c) =>
    c.json({ error: msg(c, 'serverError') }, 500),
  )
  return app
}
