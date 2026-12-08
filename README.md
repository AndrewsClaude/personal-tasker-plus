# Personal Tasker Plus

A personal task manager with a shared base for Android and PC: tasks with
deadlines and reminders (**Tasker**), weekly planning (**Planner**) and a
plain to-do list (**To Do**). Bilingual UI (Russian / English),
installable PWA with offline shell, push reminders that arrive even when
the app is closed.

## Features

- **Tasker** — tasks with due dates, times and reminders; optimistic
  delete with a 5-second Undo window; filters and search.
- **Planner** — weekly planning view over the same task base.
- **To Do** — quick list without ceremony.
- **Settings** — language (RU/EN), notification controls, test push.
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

- `src/client/` — React UI (`main.tsx`), PWA helpers (`pwa.ts`).
- `src/worker/` — API and push engine (`app.ts`, `push.ts`),
  schema (`db.ts`), auth (`auth.ts`), entrypoint (`index.ts`).
- `src/shared/` — types shared by browser and server.
- `public/sw.js` — service worker (CACHE stamped at build).
- `tests/` — bun tests incl. push/tick/time-zone coverage.
- `docs/` — [history-and-plan.md](docs/history-and-plan.md) (build log),
  [steps-2-8.md](docs/steps-2-8.md) (feature specs),
  [pinger.md](docs/pinger.md) (background pinger guide).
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
