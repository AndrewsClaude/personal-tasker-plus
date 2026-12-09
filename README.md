# Personal Tasker Plus

A personal task manager and finance tracker with a shared base for
Android phone and PC: tasks with deadlines and reminders (**Tasker**),
planning (**Planner**), income/expense tracking with goals (**Finance**).
One account — data lives on the server and is shared between devices.
Bilingual UI (Russian / English), installable PWA with offline shell,
push reminders that arrive even when the app is closed.

## Features

- **Home** — dashboard: metrics, quick actions, completion rate,
  streaks and achievements, task templates.
- **Tasker** — tasks, goals, events and day-tasks with due dates,
  priorities, effort, categories, tags and markdown notes; subtasks,
  filters and search; optimistic delete with a 5-second Undo window.
- **Planner** — calendar with dots and a 2-week mode; full cards for
  the selected day, the form always writes to that date.
- **Finance** — income/expense entries, starting wallet, savings goals
  and monthly limits with progress; donut chart by category and
  6-month income/expense bars; three currencies (RUB, EUR, USD) plus
  server-side exchange rates with automatic display conversion
  (saved data is never rewritten).
- **Settings** — theme (System / Light / Glass), language (RU/EN),
  task templates, focus timer, notification controls, test push,
  exchange rates, PWA install and update.
- **Push reminders** — Web Push via VAPID. A server tick claims due
  reminders and fans them out to each device; see
  [docs/pinger.md](docs/pinger.md) for the background setup.
- **PWA** — installable, offline shell, update flow with user confirm.

## Stack

React 19 + Hono on Cloudflare Workers (Freebuff Sites), D1 (SQLite) for
storage, Web Push + Service Worker for reminders. No build-time secrets:
VAPID keys and the tick token live only in the hosting environment.

## Start and check

```sh
bun install
bun run dev        # local preview (loopback identity, local D1)
bun test           # real D1 through Miniflare
bun run typecheck
bun run build
```

## Project layout

- `src/client/` — React UI (`main.tsx`, `lang.ts`, finance helpers
  `finance.ts`), PWA helpers (`pwa.ts`, `pwaRuntime.ts`), styles.
- `src/worker/` — API (`app.ts`), push engine (`push.ts`), schema
  (`db.ts`), auth (`auth.ts`), entrypoint (`index.ts`).
- `src/shared/` — types and API error strings shared by browser
  and server.
- `public/sw.js` — service worker (CACHE stamped at build).
- `tests/` — bun tests incl. finance, push/tick/time-zone coverage.
- `docs/` — [history-and-plan.md](docs/history-and-plan.md) (build log),
  [steps-2-8.md](docs/steps-2-8.md) (feature specs),
  [pinger.md](docs/pinger.md) (background pinger guide),
  [mission/finance/](docs/mission/finance/) (finance build journal).
- `AGENTS.md` — operating notes for AI-assisted development.

## Background reminders

Server cron does not fire on this hosting, so an external pinger calls
`POST /api/push/tick` (bearer token, no session) every minute; the app
itself also ticks opportunistically when opened. Reminders are claimed
atomically (no double-send), evaluated in each owner's time zone, and
pending ones are served to the Service Worker via
`GET /api/push/pending`. Full guide: [docs/pinger.md](docs/pinger.md).

## License

MIT — see [LICENSE](LICENSE).
