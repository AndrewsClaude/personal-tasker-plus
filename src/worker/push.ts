/* Web Push (step 2): VAPID-signed trigger pushes, no payload encryption.
 * The service worker fetches /api/push/pending on delivery and renders
 * notifications itself, so the push body stays empty and no ECDH/AES
 * code is needed. Signing (ES256) uses WebCrypto, available on Workers.
 */
import type { Env } from './auth'
import { ensureSchema } from './db'

export type PushSubscription = {
  endpoint: string
  keys: { p256dh: string; auth: string }
  timezone?: string
}

export type VapidConfig = {
  publicKey: string
  privateJwk: JsonWebKey
  subject: string
}

export type SendResult = 'sent' | 'gone' | 'failed'
export type PushSender = (
  sub: PushSubscription,
  vapid: VapidConfig,
) => Promise<SendResult>

export function readVapid(env: Env): VapidConfig | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT)
    return null
  try {
    const privateJwk = JSON.parse(env.VAPID_PRIVATE_KEY) as JsonWebKey
    if (privateJwk.kty !== 'EC' || typeof privateJwk.d !== 'string')
      return null
    return {
      publicKey: env.VAPID_PUBLIC_KEY,
      privateJwk,
      subject: env.VAPID_SUBJECT,
    }
  } catch {
    return null
  }
}

export function isValidSubscription(body: unknown): body is PushSubscription {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false
  const sub = body as Record<string, unknown>
  const keys = sub.keys
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return false
  const { endpoint } = sub
  const { p256dh, auth } = keys as Record<string, unknown>
  return (
    typeof endpoint === 'string' &&
    endpoint.startsWith('https://') &&
    endpoint.length <= 2000 &&
    typeof p256dh === 'string' &&
    p256dh.length > 0 &&
    p256dh.length <= 200 &&
    typeof auth === 'string' &&
    auth.length > 0 &&
    auth.length <= 200
  )
}

function b64urlEncode(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  let bin = ''
  for (let i = 0; i < bytes.length; i++)
    bin += String.fromCharCode(bytes[i] as number)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function jwtSegment(value: unknown): string {
  return b64urlEncode(new TextEncoder().encode(JSON.stringify(value)))
}

async function vapidHeader(
  audience: string,
  vapid: VapidConfig,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'jwk',
    vapid.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600
  const unsigned = `${jwtSegment({ typ: 'JWT', alg: 'ES256' })}.${jwtSegment({ aud: audience, exp, sub: vapid.subject })}`
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(unsigned),
  )
  return `vapid t=${unsigned}.${b64urlEncode(sig)}, k=${vapid.publicKey}`
}

/** POST one trigger push. 404/410 means the subscription is dead. */
export async function sendPush(
  sub: PushSubscription,
  vapid: VapidConfig,
): Promise<SendResult> {
  try {
    const auth = await vapidHeader(new URL(sub.endpoint).origin, vapid)
    // One hanging endpoint must not stall the whole tick for everyone
    // else. 3s is ample: this runs on the edge, push services answer fast.
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { TTL: '86400', Authorization: auth },
      signal: AbortSignal.timeout(3000),
    })
    if (res.status === 404 || res.status === 410) return 'gone'
    return res.ok ? 'sent' : 'failed'
  } catch {
    return 'failed'
  }
}

/** IANA time zone from the browser; 'UTC' when absent or unknown. */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 100)
    return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** Owner's time zone = latest subscription's zone, else UTC. */
export async function tzOfOwner(
  db: D1Database,
  owner: string,
): Promise<string> {
  const row = await db
    .prepare(
      'SELECT timezone FROM push_subscriptions WHERE owner_sub = ? ORDER BY created_at DESC LIMIT 1',
    )
    .bind(owner)
    .first<{ timezone: string | null }>()
  const tz = row?.timezone
  return tz && isValidTimeZone(tz) ? tz : 'UTC'
}

/** 'YYYY-MM-DDTHH:MM' wall clock in the given IANA zone. */
export function wallClock(now: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(now))
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

export type TickReport = { claimed: number; sent: number; failed: number }

type SubRow = { endpoint: string; p256dh: string; auth: string }

/** Send to one owner's subscriptions; drop dead (404/410) ones. */
export async function deliverToOwner(
  db: D1Database,
  owner: string,
  vapid: VapidConfig,
  sender: PushSender,
): Promise<{ sent: number; failed: number }> {
  const subs = await db
    .prepare(
      'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE owner_sub = ?',
    )
    .bind(owner)
    .all<SubRow>()
  let sent = 0
  let failed = 0
  for (const row of subs.results ?? []) {
    const sub: PushSubscription = {
      endpoint: row.endpoint,
      keys: { p256dh: row.p256dh, auth: row.auth },
    }
    const result = await sender(sub, vapid)
    if (result === 'sent') sent += 1
    else if (result === 'failed') failed += 1
    else {
      await db
        .prepare(
          'DELETE FROM push_subscriptions WHERE owner_sub = ? AND endpoint = ?',
        )
        .bind(owner, sub.endpoint)
        .run()
    }
  }
  return { sent, failed }
}

/**
 * Claim due reminders atomically (UPDATE..RETURNING, so concurrent ticks
 * never double-send), mark them sent, then push to each owner's subs.
 * A task counts as due when (due_date + reminder_time || due_time) is past
 * in the OWNER's wall clock (their subscription time zone, else UTC) —
 * never in server UTC. Owners are processed one by one because each has
 * their own "now".
 */
export async function tickReminders(
  env: Env,
  now: number = Date.now(),
  sender: PushSender = sendPush,
): Promise<TickReport> {
  const vapid = readVapid(env)
  if (!env.DB || !vapid) return { claimed: 0, sent: 0, failed: 0 }
  await ensureSchema(env.DB)
  const stamp = Math.floor(now / 1000)
  const owners = await env.DB.prepare(
    `SELECT DISTINCT owner_sub FROM tasks
     WHERE completed = 0 AND reminder_sent_at IS NULL
       AND due_date IS NOT NULL
       AND (reminder_time IS NOT NULL OR due_time IS NOT NULL)`,
  ).all<{ owner_sub: string }>()
  let claimed = 0
  let sent = 0
  let failed = 0
  for (const { owner_sub: owner } of owners.results ?? []) {
    const nowStr = wallClock(now, await tzOfOwner(env.DB, owner))
    const due = await env.DB.prepare(
      `UPDATE tasks SET reminder_sent_at = ?
       WHERE completed = 0 AND reminder_sent_at IS NULL
         AND owner_sub = ?
         AND due_date IS NOT NULL
         AND (reminder_time IS NOT NULL OR due_time IS NOT NULL)
         AND (due_date || 'T' || COALESCE(reminder_time, due_time)) <= ?
       RETURNING id`,
    )
      .bind(stamp, owner, nowStr)
      .all<{ id: string }>()
    const n = (due.results ?? []).length
    if (n === 0) continue
    claimed += n
    const delivered = await deliverToOwner(env.DB, owner, vapid, sender)
    sent += delivered.sent
    failed += delivered.failed
  }
  return { claimed, sent, failed }
}

export type DueNotification = { id: string; title: string; body: string }

/** Recently fired reminders for the service worker to render. */
export async function recentDue(
  db: D1Database,
  owner: string,
  now: number = Date.now(),
  windowMin = 15,
): Promise<DueNotification[]> {
  const since = Math.floor(now / 1000) - windowMin * 60
  const rows = await db
    .prepare(
      `SELECT id, title, due_date, COALESCE(reminder_time, due_time) AS at
       FROM tasks
       WHERE owner_sub = ? AND completed = 0
         AND reminder_sent_at IS NOT NULL AND reminder_sent_at >= ?
       ORDER BY reminder_sent_at DESC LIMIT 10`,
    )
    .bind(owner, since)
    .all<{ id: string; title: string; due_date: string; at: string }>()
  return (rows.results ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    body: `${r.due_date} ${r.at}`,
  }))
}
