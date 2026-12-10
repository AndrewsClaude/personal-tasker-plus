# AGENTS.md — Tasker (веб-клон)

## Описание проекта
Личное веб-приложение — клон Android-приложения Tasker: Todo List & Planner (`com.gemeni.tasker`).
Пять разделов: Home (дашборд: метрики, быстрые действия, процент выполнения), Tasker (цели, задачи и дела на день), Planner (календарь с точками и режимом «2 недели»), Finance (кошельки, записи доход/расход, цели, графики; валюты RUB/EUR/USD, курсы — только автопересчёт отображения), Settings (тема Система/Светлая/Стекло — белая по умолчанию, «Стекло» это 3D-глассморфизм: панели — тёмный монохром (серый→чёрный) + blur 40px, инпуты почти чёрные, border #FFF 30%, radius 24px, навигация почти прозрачная; фокус-таймер, серии). Шаблоны живут на Home: кнопка «Шаблоны» открывает панель-список на месте (в строке только «Использовать» + «⋯» с краю; меню «⋯» раскрывается строкой ниже с кнопками «Редактировать»/«Удалить» с двухшаговым подтверждением; всегда «+ Добавить новый»); создание/редактирование — через режим шаблона формы Tasker с сохранением upsert по id. Пустой шаблон при «Использовать» корректно ничего не меняет в форме. Тип `todo` («Дело на день») создаётся прямо в Tasker через выбор типа, отдельного раздела Todo нет.
Одна учётная запись работает на Android-телефоне и ПК (Windows) через браузер/PWA, данные общие — хранятся на сервере и привязаны к владельцу. Уведомлений к дедлайну в v1 нет (отложено).
Корневая папка проекта на диске пользователя: `D:/рабочие проекты/Personal Tasker Plus Planner Plus To Do List App` — весь код и файлы этого проекта дублируются туда (без `node_modules`, `dist`, `.wrangler`, `.freebuff`); рабочая копия чата живёт в своей папке, каноном для пользователя считается папка на диске D.

## Технологический стек
- Клиент: React 19 + TypeScript, Vite 8, `@vitejs/plugin-react`
- Сервер: Hono 4 на Cloudflare Workers, `@freebuff/auth` (Sign in with Freebuff)
- База: Cloudflare D1 (SQLite) через binding `DB`, доступ только bound-параметрами
- Рантайм/пакеты: Bun 1.x (`bun install`, `bun test`, `bun run`), TypeScript 5.9
- Хостинг: Freebuff Sites (Cloudflare). Деплой через `sites_prepare_next`/`sites_deploy` и `deploy.json`, локальный Worker — через `@cloudflare/vite-plugin` + Wrangler
- Сайт «Personal Tasker»: siteId `ab797d4b-c37a-4152-a4f7-0dffad4e2356`; preview `https://personal-tasker-5len3y-preview.freebuff.site` (D1 `DB` + Sign in with Freebuff на preview включены, деплой `tasker-preview-deploy-011` от 2026-12-07 (шаг 2 push + пояс владельца: тик в wall clock подписки, доказан тестом Tokyo и живьём «17:22 Мск при 14:27 UTC»; следов нет; шаг 2 push + ревью: `deliverToOwner`, честный `claimed`, `runPushOp`/`pushHint`; проверено: API 200, секция «Уведомления», консоль чистая; шаг 2 push + фон: Cron на Sites мёртв (зонд), добавлен `POST /api/push/tick` + `TICK_TOKEN` на preview, проверен curl с закрытым приложением; следов зондов не осталось; VAPID-секреты заданы на preview, проверено вживую: vapid-key, subscribe/test/unsubscribe, тик→pending, секция «Уведомления» с хинтом denied; тестовых подписок/задач не осталось; production — на версии с шагом 3, push-код туда не задеплоен); шаг 3 (PWA + авто-штамп CACHE: SW + иконки + офлайн-shell, проверено вживую: `controller:activated`, кэш `tasker-shell-v1` = 7 записей, `?tab=settings` открывает Настройки, полный цикл обновления SW проверен вживую: waiting → тост → «Обновить» → новый контроллер); production `https://personal-tasker-5len3y.freebuff.site` (D1 `DB` + Sign in with Freebuff включены, деплой `tasker-prod-deploy-003` от 2026-12-09: полный код main с Миссией «Финансы»; свои VAPID-ключи + `TICK_TOKEN` заданы секретами 2026-12-09; проверено вживую: свежая сборка, 5 вкладок, сессия logged-out + DB ok, API без сессии 401, консоль чистая). Публикацию включает только пользователь. Preview/production D1 — разные базы, данные между ними не мигрируют сами
- Язык интерфейса: русский + английский (переключатель в Настройках → Язык, словарь в `src/client/lang.ts`, выбор в `localStorage` под ключом `tasker-lang`, автоопределение по `navigator.language`)

## Структура проекта
- `src/client/main.tsx` — весь React-интерфейс (вкладки Home/Tasker/Planner/Finance/Settings, дашборд, формы, карточки, календарь с режимом «2 недели», фокус-таймер, тосты `pushToast`, сброс формы, степпер таймера, CTA в пустых состояниях, отмена удаления через Undo в тосте (DELETE уходит после окна 5с; незавершённые удаления персистятся в localStorage `tasker-pending-deletes` и добиваются при старте; 404 при коммите не воскрешает задачу; тосты Undo не вытесняются обычными) (строки «Использовать» + «⋯», инлайн-меню «Редактировать»/«Удалить» — инлайн, а не оверлей: у строк в теме «Стекло» backdrop-filter создаёт stacking context, оверлейное меню проваливается под следующую строку), режим шаблона Tasker с выбором типа чипами в «Организации»); PWA-обвязка: офлайн-баннер + `!online` в `formProps.disabled`, кнопка «Установить» (beforeinstallprompt), тост обновления SW, `?tab=` из шортката
- `src/client/finance.ts` — чистая математика финансов (конвертация валют, слияние саммари, группировки для графиков; юнит-тесты в `tests/finance*.test.ts`)
- `src/client/lang.ts` — словарь RU/EN (`STR`), плюрализация задач/дней, `detectLang`/`saveLang`, форматы дат; все новые видимые строки добавлять в оба языка
- `src/shared/apiErrors.ts` — тексты ошибок API (`API_STR`, `parseApiLang`); клиент шлёт `Accept-Language`, сервер отвечает на языке интерфейса. `Endpoint not found` — служебный английский 404, не трогать
- `src/client/filterTasks.ts` — чистая фильтрация/сортировка вкладки Tasker (юнит-тесты в `tests/filters.test.ts`)
- `src/client/pwa.ts` — чистые PWA-хелперы без DOM (`parseInitialTab` для `?tab=` из шортката манифеста; юнит-тесты в `tests/pwa.test.ts`; DOM запрещён — файл тянется worker-конфигом tsc через тесты)
- `src/client/pwaRuntime.ts` — браузерная PWA-обвязка (регистрация SW только вне localhost, `beforeinstallprompt` → кнопка «Установить», `subscribeOnline`, тост обновления SW с `SKIP_WAITING`; только client-tsconfig, в тесты не импортировать)
- `public/sw.js` — service worker (plain JS без сборки, scope `/`): навигация и `/api/*` — network-first с фолбэком в кэш/503 (JSON для API, мини-страница «Вы офлайн → Повторить» для навигаций) на языке `Accept-Language`, ассеты — cache-first, запись в кэш через `cachePut` с глушением ошибок квоты; CACHE штампуется автоматически (`tasker-shell-__SHELL_VERSION__` → `scripts/postbuild.mjs` подставляет дату-время сборки, билд падает если плейсхолдера нет); ручной бамп не нужен; старый кэш чистит activate-хендлер; обновления только с подтверждения пользователя
- `src/client/style.css` — стили (mobile-first, карточки, календарная сетка)
- `src/shared/types.ts` — общие типы `Task`, `TaskKind`, `Session`
- `src/worker/app.ts` — Hono API: `/api/session`, `/api/health`, CRUD `/api/tasks`, push-роуты `/api/push/*` (vapid-key, subscribe, unsubscribe, test, pending, tick — tick вне сессионной мидлвари, только bearer); тексты ошибок только через `msg(c, key)` из `shared/apiErrors`; GET `/api/tasks` попутно дёргает `tickReminders` через `waitUntil` (try/catch — в юнит-тестах executionCtx нет)
- `src/worker/auth.ts` — Freebuff Auth + локальный preview-identity (`local-preview` только на loopback без конфига)
- `src/worker/db.ts` — DDL таблицы `tasks` + `push_subscriptions`, `mapTask`, валидаторы даты/времени; правило миграций: индекс по новой колонке — только в `migrations` после её ALTER (индекс в `schema`-батче роняет весь батч на старых базах → 500 на всех data-роутах; регрессия покрыта `tests/migrate.test.ts`)
- `src/worker/index.ts` — entrypoint Worker (auth.wrap перед `app.fetch`) + `scheduled`-хендлер (на Sites НЕ срабатывает — доказано зондом 2026-12-07; оставлен для настоящих Workers). Фон идёт через `POST /api/push/tick` (токен `TICK_TOKEN`, без сессии) + внешний пингер раз в минуту
- `src/worker/push.ts` — Web Push без шифрования payload (триггерные пуши + `GET /api/push/pending` в SW): VAPID-JWT через SubtleCrypto, `sendPush`, атомарный `tickReminders` (UPDATE..RETURNING, `claimed` = число задач, `sender` инжектится в тестах), общий `deliverToOwner` (тик + test-роут; приводит строки подписки к типу `PushSubscription`), `recentDue`, `isValidSubscription`/`isValidTimeZone`, `tzOfOwner` + `wallClock` (due считается в поясе владельца, пояс хранится в `push_subscriptions.timezone`, фолбэк UTC); приватный JWK и subject — только из Secrets, никогда из кода
- `tests/app.test.ts` — CRUD/изоляция/валидация через Miniflare + реальный D1
- `tests/filters.test.ts` — чистая логика вкладки Tasker (`filterTasks`: статусы, чипы, поиск, сортировка)
- `tests/push.test.ts` — push-роуты (401/403/400/503, изоляция, test-счётчики) + тик напрямую с фейковым отправителем (claim ровно один раз, completed пропускается, pending per-owner); VAPID-ключи для тестов генерируются в `beforeAll`, секреты preview/prod не используются
- `tests/migrate.test.ts` — регрессия миграций: руками созданная старая таблица `tasks` обязана мигрировать при первом обращении (тест падает на схеме с индексом в батче)
- `tests/lang.test.ts` — паритет словарей RU/EN, плюрализация, форматы дат, приветствие
- `docs/pinger.md` — гайд по внешнему пинкеру напоминаний (cron-job.org, URL, токен, проверка, перевыпуск; значений токенов в файле нет)
- `docs/steps-2-8.md` — принятые детальные спеки шагов 2–8 (шаг 3 выполнен)
- `docs/history-and-plan.md` — история проекта и план развития (текущий статус, шаги 2/4–8, подготовка GitHub-публикации, открытые решения)
- `index.html`, `public/manifest.webmanifest`, `public/icon.svg`, `public/icon-*.png` — PWA-оболочка (ru, theme `#2f4a38`): PNG-иконки 192/512 + maskable (генерируются `scripts/gen-icons.py`), шорткат «Новая задача» → `/?tab=tasks`, apple-touch-icon
- `scripts/gen-icons.py` — одноразовый генератор PNG-иконок из геометрии `icon.svg` (Pillow); после генерации держать ради воспроизводимости, в сборку не входит
- `deploy.json`, `wrangler.jsonc` — конфиги Sites/Workers (не менять без запроса)
- `scripts/postbuild.mjs` — очистка `dist` от dot-файлов и `.map` (Windows-совместимый через `fileURLToPath`)

## Модель данных
Таблица `tasks`: база + `priority` (none/low/medium/high), `effort` (none/trivial/easy/medium/hard/intense), `category` (''/work/personal/shopping), `tags` (JSON, ≤10), `notes` (markdown, ≤5000), `recurrence` (none/daily/weekly/monthly/yearly), `reminder_time`/`time_start`/`time_end` (HH:MM|null, напоминание только хранится — push позже), `completed_at` (для «Готово сегодня» и серий). Вкладка Tasker показывает все типы включая `event` (фильтр типов содержит `event`), чтобы список в точности совпадал со счётчиками дашборда; клик по метрике сбрасывает фильтр типов в «all». Planner: день показывает все типы с этой датой (полные карточки), точки календаря — все типы; форма Planner всегда пишет на выбранную дату (`fixedDate`→`dueDate` эффект в `TaskForm`; остальные поля при смене дня сохраняются, ручная правка даты действует до следующего клика по календарю). `important` выставляется автоматически при `priority: high` из формы.
Владелец — всегда `user.sub` из auth, `owner_sub` из клиента игнорируется. Удаление родителя удаляет подзадачи (`parent_id = id`). PATCH частичный: отсутствующие поля сохраняют значения, явный `null` очищает; `title` обязателен только на POST, на PATCH опционален, `description`/`kind` тоже переживают PATCH без них (тест «minimal PATCH»).

## Команды (готовые к копированию)
```sh
bun install
bun run dev --port 5173 --host 127.0.0.1
bun run typecheck
bun test
bun run build
```
- `dev` поднимает Vite + локальный Worker с локальной D1; на loopback без auth-конфига действует `local-preview`
- `dev` идёт через `scripts/dev.ts` и запускает Vite на **Node**, не на Bun: плагин Cloudflare гоняет запросы в workerd через `undici.fetch(url, { dispatcher })`, а встроенный undici в Bun игнорирует `dispatcher` и лезет в `http://localhost:80` → `ConnectionRefused`. Node ищется в `NODE_BIN`, `%LOCALAPPDATA%\Programs\nodejs\node.exe`, `%ProgramFiles%\nodejs\node.exe`, затем `node` в PATH. Нужен Node `^20.19.0 || >=22.12.0` (требование Vite 8); на этой машине стоит v26.14.0 в `%LOCALAPPDATA%\Programs\nodejs`. `build`/`test` остаются на Bun
- Проверки перед завершением: `bun run typecheck` + `bun test` обязательно; для UI-изменений — `bun run build`
- Не запускать `wrangler deploy` / `sites_deploy` без прямого запроса пользователя на публикацию

## Правила работы с кодом
- TypeScript strict: без `any` в новом коде, общие типы — только в `src/shared/types.ts`
- API всегда возвращает JSON; ошибки — `{ error: '<текст на русском>' }` с корректным статусом (401 без входа, 403 чужой Origin, 400 валидация, 503 нет DB)
- Все SQL — только с `?.bind(...)`, сортировка/лимиты на стороне сервера (`LIMIT 500` для `/api/tasks`)
- Приватные ответы: `Cache-Control: private, no-store` (уже настроен для `/api/*` в `app.ts`)
- Клиент: русскоязычные строки, доступность (`aria-label`, `role="alert"` для ошибок), mobile-first (табы липкие, сетка календаря 7 колонок, брейкпоинт 760px)
- Формы: контролируемые инпуты, `maxLength` (title 200, description 2000), disabled пока `!enabled || busy`
- Пример добавления поля задачи (и клиент, и сервер, и тест):
  ```ts
  // shared/types.ts
  export type Task = { id: string; title: string; priority: 'low' | 'high' | null; /* ... */ }
  // worker/db.ts — добавить колонку в CREATE TABLE + mapTask
  // worker/app.ts — добавить ключ в allowed + валидацию
  // tests/app.test.ts — кейс 400 на невалидное значение
  ```

## Тестирование
- `tests/app.test.ts` покрывает: 401 без входа, CRUD + изоляцию `alice/bob`, 403 чужой/пустой Origin, 400 невалидный ввод, 413 перелимит body, 503 без DB, local-preview только на loopback, persistence новых полей задачи
- `tests/filters.test.ts` + `tests/lang.test.ts` + `tests/pwa.test.ts` + `tests/finance*.test.ts` покрывают клиентскую логику без браузера
- Новую чистую логику клиента выносить в тестируемые модули (как `filterTasks.ts`), а не держать внутри компонентов
- Тестовая идентичность инжектится только в фабрику `createApp(fn)`; `src/worker/index.ts` всегда использует реальный SDK — этот механизм не менять
- Новые поля/эндпоинты — сначала тест на изоляцию владельцев и валидацию, потом код

## Ограничения и запреты
- НЕ менять без явного запроса: `deploy.json`, `wrangler.jsonc`, схему `tasks` (миграции — только по просьбе), `src/worker/auth.ts` (провайдер auth), публичный контракт `/api/*`
- НЕ добавлять зависимости (особенно auth/БД/уведомления) без причины и согласования
- НЕ хранить секреты в коде; клиент никогда не видит `FREEBUFF_CLIENT_ID` напрямую
- НЕ делать `git push`, reset, deploy, публикацию Site, `sites_enable_auth` / `sites_add_storage` без просьбы
- НЕ угадывать Google OAuth / логин-пароль: на Sites поддерживается только Sign in with Freebuff

## Критерии готовности
- [ ] `bun run typecheck` — зелёный
- [ ] `bun test` — все тесты зелёные (включая новые на изменённую логику)
- [ ] `bun run build` — зелёный (для клиентских/Worker изменений)
- [ ] Ручная проверка: dev-сервер отвечает 200, `/api/session` возвращает mode, ключевой сценарий (создать → отметить → подзадача → календарь → удалить) проходит в Preview
- [ ] Нет новых файлов без необходимости; правки в существующих файлах, стиль и русский текст консистентны
