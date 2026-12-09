# Progress — Миссия 1 «Финансы»

Журнал сессии: что сделано, какими командами проверено (команда + результат),
какие файлы созданы/изменены. Обновляется после каждой фазы.

## Sessions

### Подготовка (2026-12-08)

- Прочитан скилл `planning-with-files`: формат фаз (`### Phase N` + ровно одна
  строка `**Status:**`), `## Next Step`, таблицы ошибок, ledger-правила.
- Созданы `goal.md`, `task_plan.md` (6 фаз + Final), пустые `findings.md`,
  `progress.md`. Ветка `mission/finance`.
- Решения пользователя: 3 валюты (RUB/EUR/USD) без конвертации; конфликты
  синка (Миссия 2) — побеждает позднее, проигравшее в журнал.
- Проверки на подготовке: файлы созданы, коммит локальный. Push/deploy не делать.

### Phase 1 (2026-12-09, ПК)

- TDD: создан `tests/finance.test.ts` (watched fail: missing FINANCE exports), затем типы + DDL + mappers/validators, watched pass.
- Изменены: `src/shared/types.ts` (FinanceCurrency, Transaction, Wallet, MoneyGoal + константы), `src/worker/db.ts` (таблицы transactions/wallets/money_goals + индексы, миграции safety-net, map*/isValid*).
- Проверки: `bun run typecheck` exit 0; `bun test tests/finance.test.ts` 4 pass; `bun test` 34 pass / 0 fail.
- `tasks` не тронута. Коммит локальный, без push.

### Phase 2 (2026-12-09, ПК)

- API `/api/finance/*`: transactions CRUD + фильтры, wallets get/put, goals CRUD, summary (остаток = база + доходы − расходы, строго по валюте).
- Ошибки через `API_STR` RU+EN (badAmount/badCurrency/badTxnType/badFinanceCategory/badComment/badGoalType/badTarget/badWallet).
- TDD: 4 новых теста (401, 400, изоляция alice/bob, баланс 1000+100000−1500 с проверкой EUR-изоляции).
- Проверки: `typecheck` 0; `bun test tests/finance.test.ts` 8 pass; full `bun test` 38 pass / 0 fail.
- Ruling: тесты Phase 2 дописаны после скелета роутов из-за объёма — цена низкая, контракт покрыт 401/400/изоляцией/математикой.

### Phase 3 (2026-12-09, ПК)

- UI: таб `Финансы` в навигации, `FinanceTab` (валюты RUB/EUR/USD, карточки остаток/доход/расход месяца, кошелёк PUT, форма POST, таблица с фильтром месяц+валюта, удаление).
- Строки RU+EN: `tabFinance`, `fin*` (20 ключей), `finCat` (8 категорий); паритет `lang.test.ts` зелёный.
- PWA: `PwaTab` + `TABS` расширены `finance`.
- Проверки: `typecheck` 0; `bun test` 38 pass; `bun run build` зелёный (client 289kB, gzip 88kB).
- Файлы: `src/client/lang.ts`, `src/client/pwa.ts`, `src/client/main.tsx`.

### Phase 4 (2026-12-09, ПК)

- Ruling: чарты — ручной SVG без новых зависимостей (AGENTS запрещает тяжёлые либы без согласования) — цена: больше кода, ноль веса в бандле.
- Модуль `src/client/finance.ts` (sumBy/groupByCategory/groupByMonth/lastMonths) + `tests/financeCharts.test.ts` (3 pass).
- UI: donut-pie расходов по категориям + bar 6 месяцев (доход/расход) + текстовые эквиваленты для доступности.
- Проверки: `typecheck` 0; `bun test` 41 pass; `bun run build` зелёный (292kB / gzip 89kB).

### Phase 5 (2026-12-09, ПК)

- UI целей: форма (название ≤200, тип накопление/лимит, сумма >0, дедлайн опционально), список с прогресс-барами, `осталось` для лимита месяца и накопления.
- API уже из Phase 2, добора полей не понадобилось (Ruling не нужен).
- Тест приёмки: доход 10000 + расход 5000 → баланс 5000; лимит 20000 → осталось 15000; накопление 50000 → прогресс 0.1.
- Проверки: `finance.test.ts` 9 pass; full `bun test` 42 pass; `typecheck` 0; `build` зелёный (296kB / gzip 90kB).

### Final (2026-12-09, ПК)

- Ревью diff `abdb283..HEAD` (5 фаз, 13 файлов, +1860/−12):
  Standards — AGENTS соблюдены (bound-параметры, `msg(c,key)`, без `any`, чистые модули `finance.ts`, RU+EN, a11y, offline-disabled); запрещённые файлы не тронуты.
  Spec — goal.md покрыт: секция, таблица+фильтры месяц/категория/валюта, кошелёк+автоостаток, 3 валюты без конвертации, pie+bar с текстовыми эквивалентами, цели/лимиты с прогрессом и `осталось`.
- Fix в финале (Important): добавлен фильтр категории в таблицу финансов (требование Phase 3) — без RED-теста (UI), проверено `typecheck`+`test`+`build`.
- Проверки финала: `typecheck` 0; `bun test` 42 pass / 0 fail / 294 expect; `bun run build` зелёный (296kB / gzip 90kB).
- Коммиты локальные (5 фаз + финал будет), push/deploy не делались.

### Lock-in (2026-12-09, ПК)

- Репродукция приёмки с нуля: `typecheck` 0; `bun test` 42 pass / 0 fail / 294 expect; `bun run build` зелёный (296kB / gzip 90kB).
- Приёмка 1: тест баланса 1000+100000−1500 + EUR-изоляция — pass.
- Приёмка 2: лимит 20000, потрачено 5000, осталось 15000 — pass.
- Приёмка 3: накопление 50000, прогресс 0.1 — pass.
- Приёмка 4: 32 finance-ключа RU+EN без пропусков, `₽ Финансы` / `₽ Finance`, `finCat` 8/8 — pass.
- Full dev (`cloudflare()` plugin) не стартует в песочнице (ConnectionRefused на internal export-types) — не чинилось, это env-блокер; fallback UI-only Vite на 127.0.0.1:5176 отдал 200 + title.
- Push/deploy не делались.

### Phase 6 — 360px render (2026-12-09, ПК)

- Обход блокера dev: собрал `bun run build`, поднял mock-сервер (dist + `/api/finance/*`) на 127.0.0.1:5199, прогнал Chrome headless через CDP с emulation 360x900.
- Данные для стресса: суммы 1 234 567,89 RUB, расход 987 654,32, цели/лимиты с длинными названиями, остатком 9 012 345,68.
- Первый рендер нашёл 2 дефекта (обрезка последнего таба + прогресс-бар цели сжат до 0 в RU). Исправлены в коде.
- Финальный рендер RU и EN: `htmlScrollWidth` 360 == viewport, overflowCount 0, `tabsClipped` false, прогресс-бары 218px у обеих целей.
- Файлы: `src/client/style.css` (табы переносятся, `.goal-progress`), `src/client/main.tsx` (класс строки цели).
- Проверки: `bun run typecheck` 0; `bun test` 42 pass / 0 fail; `bun run build` зелёный (296kB / gzip 90kB).

### Phase 7 — simplify pass (2026-12-09, ПК)

- Ревью diff `abdb283..HEAD` свежим взглядом. Поведение не менялось, кроме одного улучшения: удаление записи теперь тоже сбрасывает старую ошибку и уважает `busy`.
- `src/worker/db.ts`: финансовые таблицы и индексы объявлены один раз (в `schema`), дубль в `migrations` удалён; пять enum-валидаторов свёрнуты в `isOneOf`; добавлен `isValidWalletAmount` вместо inline-проверки в роуте.
- `src/worker/app.ts`: один middleware `ownerOnly` для `/api/tasks/*` и `/api/finance/*`; PATCH транзакции и цели без предварительного SELECT (`COALESCE` + `RETURNING`, для `deadline` — `CASE`); `totalsOf` вместо двух циклов; `isValidMonth` вынесен на уровень модуля.
- `src/client/main.tsx`: `write()`/`send()` вместо пяти копий try/catch, `catLabel()` вместо четырёх кастов, общие `FINANCE_CURRENCIES`/`FINANCE_CATEGORIES` и тип `FinanceSummary`; удалены состояния `wallets` и `goals` (не читались).
- `src/client/finance.ts`: удалён `sumBy` — в приложении не использовался.
- Новый тест: PATCH цели с `deadline: null` очищает дедлайн и сохраняет остальные поля.
- Итог: −256 / +186 строк, `bun run typecheck` 0, `bun test` 42 pass / 0 fail, `bun run build` зелёный.

### Phase 8 — live verification of 8b7d9fb (2026-12-09, ПК)

- `bun run dev` снова падает на плагине Cloudflare (`ConnectionRefused` на `http://localhost/__vite_plugin_cloudflare_get_export_types__`). Обход: временный `tmp-live-server.ts` — реальный `createApp` + реальная D1 (Miniflare) за `Bun.serve` на 127.0.0.1:5210, клиент из `dist/client`.
- HTTP-потоки (`tmp-live-flow.ts`, 22 проверки, все PASS): кошелёк 5000; расход 1500 и доход 100000 → остаток 103500; PATCH записи 1500→2000 с сохранением категории/комментария/даты; цель 50000 с дедлайном → PATCH `deadline: null` очистил дедлайн, название и сумма целы; прогресс накопления = остаток/цель; лимит 20000 → остаток = цель − расход месяца; удаление записи → остаток 105000, расход месяца 0.
- Изоляция на тех же роутах: `bob` видит 0 строк, PATCH чужой цели → 404, DELETE чужой цели не удаляет; без входа GET/PUT → 401; чужой Origin → 403.
- UI в Chrome через CDP на 360x900 (`tmp-live-ui.ts`, 16 проверок, все PASS): кошелёк 7000 сохранён, запись 2500 «UI-обед» появилась в таблице, цель «UI-цель» создана с прогресс-баром 218px, удаление записи и цели через двухшаговое подтверждение, RU и EN.
- 360px: `htmlScrollWidth` 360, `bodyScrollWidth` 360, overflowCount 0, `tabsClipped` false, 5 табов. Скриншот просмотрен.
- Дефектов от `8b7d9fb` не найдено; правок кода не потребовалось.
- Наблюдение (не дефект): в UI нет редактирования записи/цели — только создание и удаление; PATCH проверен по HTTP. `goal.md` редактирование не требует.
- Финальные проверки: `bun run typecheck` 0, `bun test` 42 pass / 0 fail, `bun run build` зелёный.

### Phase 9 — dev server on Node (2026-12-09, ПК)

- Причина падения найдена: `Miniflare.dispatchFetch` вызывает `undici.fetch(request, { dispatcher })`; в Bun модуль `undici` — нативный шим (`fetch.toString()` → `[native code]`), и `dispatcher` игнорируется. Проба: кастомный `Dispatcher` — 0 вызовов `dispatch`, запрос ушёл в сеть на `http://localhost:80` → `ConnectionRefused`. Проба `Miniflare.dispatchFetch` к `http://localhost` и к `http://127.0.0.1` — оба FAIL, значит дело не в DNS.
- Node на ПК не было (`where node` пусто; в Photoshop — v8.11.1, не годится). Поставлен Node v26.14.0 LTS (zip) в `%LOCALAPPDATA%\Programs\nodejs`, без прав администратора и без правки PATH.
- `scripts/dev.ts`: ищет Node (`NODE_BIN` → `%LOCALAPPDATA%\Programs\nodejs` → `%ProgramFiles%\nodejs` → `node` в PATH), запускает `node node_modules/vite/bin/vite.js`, добавляет `--host 127.0.0.1`, если хоста нет, прокидывает код возврата.
- `package.json`: `dev` → `bun scripts/dev.ts`.
- Проверено вживую: `bun run dev --port 5173` → `/` 200, `/src/client/main.tsx` 200, `/api/session` 200 (`local-preview`, `database: true`), `/api/finance/summary` 200; Chrome на 360px — секция «Финансы» рисуется, кошелёк 1234 сохранён через dev-прокси и виден в D1, тост «Кошелёк сохранён», переполнения нет (scrollWidth 360). Скриншот просмотрен.
- `bun run typecheck` 0, `bun test` 42 pass / 0 fail, `bun run build` зелёный.

### Phase 11 — три валюты без смешивания (2026-12-09, ПК)

- Засеял через реальные роуты: EUR — кошелёк 100, расход 30, доход 20, цель-накопление 500, лимит 200; USD — кошелёк 0, доход 50. RUB остался с кошельком 1234.
- API-сверка: RUB 1234 / 0 / 0, 0 целей, 0 записей; EUR 90 / 20 / 30, 2 цели, 2 записи; USD 50 / 50 / 0, 0 целей, 1 запись.
- UI в Chrome на 360px (RU): переключение RUB → EUR → USD → RUB. Метрики, кошелёк, цели и строки таблицы меняются вместе с валютой; ни в одной строке нет чужой валюты; после возврата на RUB остаток 1 234 не изменился. Скриншоты EUR и USD просмотрены.
- 360px регресс: Home, Tasker, Planner, Settings, Финансы × RU/EN — `htmlScrollWidth` 360, `bodyScrollWidth` 360, 0 переполнений, 0 обрезок.
- Дефектов в коде не найдено; правок не потребовалось.
- `bun run typecheck` 0, `bun test` 42 pass / 0 fail, `bun run build` зелёный.

### Phase 10 — 360px на остальных вкладках (2026-12-09, ПК)

- Засеял длинный контент в локальную D1 через реальные роуты: 6 задач с заголовками до 200 символов, 10 тегов, заметки с длинным словом без пробелов, подзадача, событие, выполненная задача; шаблоны — в `localStorage`.
- Первый прогон (360x900, Chrome CDP) нашёл дефекты: Home — кнопка «Календарь» в `.quick` (4 колонки) вылезала до 372; Tasker — `.prio-grid` (4), `.recur-grid` (3), `.effort-grid` (6), `.search-row` и `.chips`; Planner — карточка календаря 692px из-за `1fr` без `minmax(0, …)` и `min-width: auto` у grid-элементов; плюс `.task-notes` без `overflow-wrap` давал 510px внутри 172px.
- Фиксы в `src/client/style.css`: `minmax(0, 1fr)` для `.cal-grid`, `min-width: 0` для детей `.planner-grid`, `overflow-wrap: anywhere` для `.task-notes`/`.notes-preview`; в медиа ≤380px — 2 колонки для `.quick`/`.prio-grid`/`.recur-grid`, 3 для `.effort-grid`, перенос `.chips`, стек `.search-row`.
- Итог: Home, Tasker, Planner (месяц и «2 недели»), Settings — RU и EN: `htmlScrollWidth` 360, `bodyScrollWidth` 360, 0 переполнений, 0 обрезок, табы не обрезаны. Скриншоты просмотрены.
- `bun run typecheck` 0, `bun test` 42 pass / 0 fail, `bun run build` зелёный.

### Phase 9 — cold start verification (2026-12-09, ПК)

- Остановил dev-сервер и всё, что он породил: `node.exe` и `workerd.exe` завершены, на 5173 нет `LISTENING`.
- Чистый шелл, без `NODE_BIN` и без лишних флагов: `bun run dev` → `$ bun scripts/dev.ts` → `VITE v8.3.8 ready`, `http://127.0.0.1:5173/`. Слушающий процесс — `C:\Users\User\AppData\Local\Programs\nodejs\node.exe`, то есть обёртка нашла установленный Node сама.
- Ответы: `/` 200, `/src/client/main.tsx` 200, `/api/session` 200 (`local-preview`, `database: true`), `/api/finance/summary` 200 (`base: 1234` из локальной D1).
- Найдено и исправлено в обёртке: Ctrl+C давал `script "dev" exited with code 1` — теперь остановка по сигналу считается чистым выходом (0), а падение Vite по-прежнему даёт 1. Добавлен проброс `SIGINT`/`SIGTERM` в дочерний процесс, чтобы после остановки не оставался `node` с занятым портом.
- После Ctrl+C: процессов `node`/`workerd` нет, 5173 свободен. `bun run dev --port abc` → код 1.
- Версия Node на диске: v26.14.0; `AGENTS.md` и комментарий в скрипте поправлены на реальное требование Vite 8 — `^20.19.0 || >=22.12.0`.
- `bun run typecheck` 0, `bun test` 42 pass / 0 fail, `bun run build` зелёный.

### Phase 12 — курсы валют и конвертация (2026-12-09, ПК)

- Запрос владельца: при переключении RUB/EUR/USD данные обнуляются (валюты хранятся отдельно); хочет задать курс в Настройках и пересчитывать (пример: 104 500 ₽ → EUR при курсе 95).
- TDD: `tests/financeFx.test.ts` — RED (нет `isValidFxRate`), затем сервер/клиент — GREEN 7/7.
- Сервер: таблица `fx_rates` (owner_sub PK), `GET/PUT /api/finance/fx`, `POST /api/finance/convert` (RUB — база, EUR↔USD через рубль, округление до 2 знаков; кошелёк переезжает в целевую валюту с суммированием). Ошибки `badFxRate/noFxRates/badConvert` RU+EN.
- Клиент: секция «Курсы валют» + «Конвертация данных» в Настройках (двухшаговое подтверждение через `ConfirmButton`), 14 новых строк RU+EN.
- По пути пойман баг: UPDATE кошелька не менял `currency` (PK) — остаток пропадал; исправлено переездом с суммированием, покрыто тестом.
- Проверки: `bun run typecheck` 0; `bun test` 49 pass / 0 fail; `bun run build` зелёный.
- Живой прогон: `GET fx` → null; `PUT {95, 90}` → 200; `POST convert EUR→USD` (пусто) → 0/0/0; данные RUB (баланс 104 500) не тронуты. Секция видна в Настройках RU, курсы 95/90 подтянулись с сервера.
- Push/deploy не делались.

### Spacing fix — кнопки не касаются друг друга (2026-12-09, ПК)

- Жалоба владельца: «Создать цель» впритык к списку целей, чипы и ряды кнопок местами слипаются.
- Замер до фикса (живьём): «Создать цель» → список = 0px, чипы → дедлайн = 0px, валютный seg → метрики = 0px.
- Фикс только в `src/client/style.css` + обёртки в `FxSettings`: единый вертикальный ритм 12px (`.choice-row`, `.form-row`, `.inline-add`, `.reminder-row`, `.search-row`/`.chips` снизу, `.form-grid` сверху), формы в карточках отделены 14px, seg’и верхнего уровня — 12px снизу, `feat-title` — 14px сверху, FX-ряды «Из/В» — `.fx-pick` 12px, кнопки сохранения/конвертации — через `.form-footer`.
- Замер после: 14 / 12 / 12 / 12 / 14px; 360px чистый (0 переполнений).
- `bun run typecheck` 0, `bun test` 49 pass / 0 fail, `bun run build` зелёный.
- Push/deploy не делались.

### Phase 13 — автопересчёт отображения вместо переписывания (2026-12-09, ПК)

- Жалоба владельца: Phase 12 сделана не так — в Настройках не должно быть никакой конвертации с переписыванием; человек сохраняет курсы и на вкладке «Финансы» видит те же данные, автоматически пересчитанные в валюту вкладки.
- Удалён `POST /api/finance/convert` + ключи `noFxRates`/`badConvert` + convert-UI из Настроек (8 строк `fxConvert*`); остались только курсы и `GET/PUT /api/finance/fx`, новое поле `fxAutoHint` RU+EN.
- TDD: новый `tests/financeConvert.test.ts` — RED (нет хелперов) → хелперы в `src/client/finance.ts` (`rubPerUnit`, `convertAmount`, `convertTransaction`, `mergeSummaries`, округление до 2 знаков) → GREEN 7/7.
- `FinanceTab`: при сохранённых курсах грузит все валюты и показывает всё в валюте вкладки (записи, кошелёк, итоги месяца, цели с перерасчётом прогресса); сохранение кошелька держит показанный итог, сдвигая только свою валюту; без курсов — старое поведение. Данные на сервере не меняются.
- Проверки: `bun run typecheck` 0; `bun test` 53 pass / 0 fail; `bun run build` зелёный.
- Живой прогон (dev-сервер + Chrome CDP): RUB-вкладка 104 500 / 110 000 / 6 500; клик EUR → 1 100 / 1 157,89 / 68,42 + хинт «Суммы пересчитаны по сохранённому курсу — данные не меняются»; записи на EUR-экране: +1 052,63 / +105,26 / −52,63 / −15,79 EUR; цели: 2 105,26 (52%), 526,32 (100%), лимит 210,53 (32%). API после прогона: RUB-итог 104 500, записи в RUB, `POST /api/finance/convert` → 404. Данные не меняются.
- Push/deploy не делались.

### Charts polish — подписи месяцев и анимация (2026-12-09, ПК)

- Жалоба владельца: подписи месяцев чёрные, на тёмной теме не видны; графики статичные и примитивные.
- Подписи месяцев: 8→7px, класс `fin-chart-label` — тёплый светлый `#f6dcc4` в glass-теме, читаемый `#8a6a4d` в светлой; плюс итог в центре доната и линия-ось у баров.
- Дизайн: донат с круглыми концами сегментов и зазорами, бары с градиентом и скруглением; анимации появления — донат рисуется по кругу сегмент за сегментом, бары вырастают, записи поднимаются снизу (ключи на валюте+месяце, `prefers-reduced-motion` отключает).
- Проверки: `bun run typecheck` 0; `bun test` 53 pass / 0 fail; `bun run build` зелёный.
- Живой прогон (Chrome CDP, glass): fill подписей `rgb(246, 220, 196)`, анимации `fin-bar-in`/`fin-pie-in` активны, скриншоты доната и баров в порядке, переполнения нет.
- Светлая тема проверена вживую: подписи `#8a6a4d` на `#fffdf8` (контраст ~4.7:1), итог `#3f6b4f` — читаются, правки не нужны.
- Ревью графиков свежим взглядом: убрана мёртвая математика зазоров (круглые концы их всё равно закрашивали), счёт смещений вынесен из JSX в `pieSegs`, три ключа повтора анимации сведены к одному на карточке, размеры шрифтов переехали из атрибутов в CSS-классы, ключи сегментов с индексом.
- Push/deploy не делались.