# Frontend standard — worca-next web

**Статус: ПРИНЯТ вместе с T6.1 (2026-11-08).** Правило для кода в `apps/web/**`.
`MUST` — обязательное, `MUST NOT` — запрет, `SHOULD` — сильная рекомендация
(отклонение объясняется в PR). Машинная часть — в `.oxlintrc.json` (override
`apps/web/**`) и `apps/web/scripts/check-architecture.mjs`; этот документ —
источник решений для того, что линтер не проверяет.

Источники: FEOD (skill `feod`: layers, import matrix, modules, common),
`docs/adr/0001-modular-ddd.md`, `docs/standards/CODING_STANDARD.md`,
bankai `docs/adr/0005-react-lint-policy.md` (prior art по React-правилам),
раскладка YeaHub `src/shared` → `common/{ui,config,libs,assets}`, React 19 docs.

## 1. Стек

React 19.3, Vite 8.3, TypeScript 7 (strict), React Router 7, Tailwind 4 +
shadcn/ui primitives, Effect Schema 4 (декодирование контрактов), Vitest 5 +
@testing-library/react, Playwright. Версии пинованы точно в
`apps/web/package.json`. Новый UI-кит или CSS-in-JS не добавляем.

## 2. Слои FEOD

```
src/
  global/         # только ambient: vite-env.d.ts, .d.ts; никто не импортирует
  common/         # переиспользуемое без бизнес-логики
    ui/           # примитивы (Button, Input, Card, Badge, Spinner, EmptyState, ErrorState)
    config/       # env, routes, app-константы; чистый TS
    libs/         # каркас-агностичные хелперы (cn, format-date)
  modules/<Name>/ # бизнес-логика; единственный публичный API — index.ts
  pages/          # URL → композиция; тонкие
  app/            # bootstrap, router, layout, providers, error boundary, styles
```

| Слой | Что можно импортировать | Кто импортирует |
|---|---|---|
| `global` | — | никто (подключён tsconfig/`vite-env.d.ts`) |
| `common` | common | modules, pages, app |
| `modules` | common, другие modules (только `@/modules/<Name>`) | modules, pages, app |
| `pages` | common, modules (public API) | app |
| `app` | всё ниже | никто |

Правила:

- `modules/<Name>/index.ts` — единственный вход модуля. Глубокие импорты
  (`@/modules/runs/RunCard`) запрещены (lint).
- В `common` **нет** barrel-файлов и `index.ts`; импортируется конкретный файл
  (`@/common/ui/button`).
- `global` не импортируется никогда.
- `pages` тонкие: заголовок, композиция модулей, ссылки. Бизнес-логики, fetch и
  маппинга данных в страницах нет.
- `app` владеет bootstrap/router/layout/providers/error boundary; бизнес-логики
  нет.
- `common → modules` только через IoC (интерфейс в common, реализация и
  подключение в `app`); линтером не проверяется — правило ревью.
- Между `modules` — только публичный API, без «зигзагов» и циклов
  (`import/no-cycle`).


### 2.1 Внутренняя структура модуля (MANDATORY)

Плоские файлы в корне модуля запрещены: модуль — это папка с фиксированными
подпапками. Это проектный override FEOD: вместо generic `ui/` модуль использует
`containers/` (smart/connected) и `presentational/` (dumb, только props/слоты);
`common/ui` остаётся кросс-модульным dumb-набором примитивов/каркасов. В корне лежат только `index.ts` (публичный API) и `__tests__/`
(колокейтед тесты).

```
modules/<module>/
  index.ts        # публичный API модуля: только реэкспорт
  model/          # хуки, контроллеры, состояние, polling/browser-эффекты; без JSX
  containers/     # «умные» компоненты: доменные props, вызовы model/
  presentational/ # «глупые» компоненты: только props/слоты, без хуков
  lib/            # чистые функции и ACL-маппинг wire→client; без React
  __tests__/      # тесты модуля
```

- **Умный компонент** (`containers/`) знает домен: принимает доменные типы,
  композирует dumb-компоненты, stateful-контейнеры и `common/ui`, а поведение
  берёт из хуков `model/`. Хуки не обязательны: `RunFacts`/`RunDetailLoaded`
  собирают доменные блоки без собственных хуков. Сам fetch не вызывает — только
  через `model/`. Пример: `RunDetailView` = `useRunDetail` + `RunFacts` +
  `common/ui`.
- **Глупый компонент** (`presentational/`) — почти без логики: только props, слоты
  (`children`/render-props), стили и разметка; никаких хуков, эффектов,
  запросов и доменного состояния. Если он нужен двум и более модулям — он
  переезжает в `common/ui`.
- **Слоты — предпочтительный способ переиспользования.** Общий каркас живёт в
  `common/ui` (например `field.tsx`, `textarea.tsx`, `table.tsx`); конкретные
  формы — умные компоненты своих модулей, передающие поля слотами. Дублировать каркас или
  копировать разметку формы в двух модулях запрещено.
- **Хуки — только в `model/`**, файл `use-<thing>.ts`, один хук на файл, тест
  рядом (`__tests__` внутри модуля). В `containers/` — только вызовы хуков, не
  определения.
- `lib/` — чистые функции без React и побочных эффектов: ACL-маппинг
  (`to-run.ts`), форматтеры, предикаты, сортировки.
- `.tsx` лежит только в `containers/` или `presentational/`; допустимые папки —
  `model/`, `containers/`, `presentational/`, `lib/`, `__tests__/` (проверяет
  layout-checker). Доменные relative-импорты внутри модуля разрешены: для
  `apps/web/src/modules/**` правило `import/no-relative-parent-imports` отключено,
  а границу модуля/направление зависимостей проверяет `check-module-layout.mjs`.
- `index.ts` реэкспортирует только нужное снаружи; внутренние папки приватны,
  глубокие alias-импорты запрещены lint'ом.
- Инфраструктурный модуль без UI (например `modules/http`) может не иметь
  `model/` и `containers/`, но `lib/` и `index.ts` обязательны; отклонение
  фиксируется в PR.

Раскладку проверяет `apps/web/scripts/check-architecture.mjs`: файлы в корне
модуля кроме `index.ts`/`__tests__` и хуки вне `model/` — ошибка.

## 3. Импорты и алиасы

- Cross-level — только `@/...` (`@/common/libs/cn`, `@/modules/runs`).
- In-level/in-module — относительные (`./router`, `./RunCard`).
- Относительные импорты «вверх» (`../`) в production-коде запрещены
  (`import/no-relative-parent-imports`); поэтому внутренности модуля/слоя
  плоские, а тесты — единственное исключение.
- Только `import type` для типов (`verbatimModuleSyntax`), без side-effect
  импортов (кроме css и test-setup, для них точечный allowlist).
- Между пакетами — `@worca-next/*`; `@worca-next/contracts` — единственный
  источник wire-схем.

## 4. Стиль компонентов (MANDATORY)

```tsx
type RunCardProps = { readonly run: Run }

export const RunCard = ({ run }: RunCardProps) => <article>{run.title}</article>
```

- Компонент — **только** стрелочная функция с явно типизированными props:
  `export const Name = (props: Props) => …`. Никаких `function Name()`, классов,
  `React.FC`, `FC`, `FunctionComponent`, `SFC`, `StatelessComponent`, `VFC`,
  `VoidFunctionComponent`, `forwardRef` (в React 19 `ref` — обычный prop).
- Правила: `react/function-component-definition` (arrow-function для named и
  unnamed), `react/prefer-function-component`, `typescript/no-restricted-types`,
  `no-restricted-imports` (запрет FC-алиасов и `forwardRef` в импортах из
  `react`; namespace-импорт `import * as React` тоже попадает под запрет).
- `react/button-has-type`, `react/jsx-pascal-case`, `react/self-closing-comp`,
  `react/jsx-boolean-value` — error; `react/react-in-jsx-scope` — off
  (`jsx: react-jsx`).
- Naming: компоненты — `PascalCase` (`RunCard`), функции/хуки —
  `camelCase` (`useRuns`, `toRun`), константы — `UPPER_SNAKE` только для
  истинно глобальных (в остальном `camelCase`), файлы — `kebab-case.tsx`
  (`run-card.tsx`) либо имя компонента файлом (`RunCard.tsx`) для компонентов;
  props-тип — `<Component>Props`.
- Props: named type alias при >1 поле, поля `readonly`; колбэки — `onX`;
  children — `ReactNode`. Дефолты — в деструктуризации, не `defaultProps`.
- Default export запрещён, кроме будущих lazy-роутов, где его требует
  React Router.
- `react/button-has-type` выключен точечно для `common/ui/button.tsx`: это
  единственный примитив, который сам гарантирует `type="button"` по умолчанию,
  а правило не видит значение через проп. Новые кнопки — только через `Button`.
- **Следствие arrow-only:** объявление теряет hoisting — порядок объявлений
  важен, helper'ы держим выше компонента. `--fix` правило не переписывает,
  только suggestion (`--fix-suggestions`), потому что механическая замена
  ломает ссылки вперёд. Prior art: bankai `docs/adr/0005-react-lint-policy.md`.

## 5. Хуки

- `react/rules-of-hooks` и `react/exhaustive-deps` — error, вызывать хуки только
  на верхнем уровне компонента/хука. Дублирующие compiler-правила
  `react/hooks` и `react/exhaustive-effect-dependencies` выключены, чтобы не
  было двойных диагностик; остальные React Compiler правила остаются
  (`react/purity`, `immutability`, `set-state-in-effect`, `error-boundaries`,
  `refs`, …).
- Кастомные хуки — `useX`, лежат только в `modules/<Name>/model/`
  (`modules/runs/model/use-runs.ts`); в `containers/` — вызовы, не определения.
  `lib/` чистый: без React и DOM-эффектов; browser-эффекты (visibility/poll
  timers) живут в `model/`.
- Перед своим хуком проверить библиотеку
  [`@siberiacancode/reactuse`](https://github.com/siberiacancode/reactuse):
  если там есть подходящий хук (`useEvent`, `useDebounce`, `useToggle`,
  `useIntersectionObserver`, `useLocalStorage`, …) — берём его. Свой хук пишем
  только для доменного поведения (`useRuns`) или если в библиотеке нет
  аналога.
- `useEffect`: побочные эффекты — в эффекте, обновление state — в async
  callback или обработчике события (не синхронно в теле эффекта). На каждый
  эффект с подпиской — cleanup; async-запросы отменяются `AbortController`.
- Зависимости не «затыкаем» disable-комментариями; если список неверный —
  меняем структуру.

## 6. Где живёт состояние

- **Server state** — в модели модуля
  (`modules/<Name>/model/use-<entity>.ts`), который
  вызывает `modules/http`; UI получает данные и колбэки props'ами. Состояния
  явные: `loading | error | ready` (плюс empty как `ready` с пустым списком).
- **Local UI state** — в компоненте, которому он принадлежит (открыто/закрыто,
  черновик поля). Не поднимаем выше без причины.
- **URL** — источник состояния для фильтров/пагинации, когда они появятся
  (T6.2+); храним в search params, не в глобальном сторе.
- Глобальный стор (context/zustand) не вводим, пока данные не нужны
  нескольким несвязанным веткам дерева; тогда решение фиксируется ADR.

## 7. Данные: один HTTP-модуль и ACL

- `modules/http` — **единственное** место с `fetch` (lint
  `no-restricted-globals`); другие модули импортируют его public API.
- Ответ декодируется контрактной схемой через канонический JSON-codec:
  `Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(RunDtoSchema)))`.
  Сырой JSON не доверяем; ошибка декодирования — исключение, не «данные».
- Ошибки: `HttpError` (status `0` — сетевая ошибка, иначе HTTP-статус);
  UI показывает сообщение, не стек.
- **Anti-corruption layer:** wire-DTO не покидает модуль. Клиентский тип
  (`modules/runs/lib/run.ts`, `Run`) — независимый: свои имена (`title` вместо
  `prompt`), свои типы (`Date` вместо `DateTime`), свой union статусов.
  Маппинг — `modules/runs/lib/to-run.ts`; новый статус сервера ломает компиляцию
  (`satisfies Record<RunDto["status"], RunStatus>`), пока адаптер не обновят.
- `common/ui`, `pages` и чужие modules **не видят** `RunDto`/`DateTime`/Effect
  Schema — это детали границы.
- Каждый fetch-хук отменяет запрос в cleanup; параллельные повторы не плодим.

## 8. Стили и дизайн-токены

- Tailwind 4 + shadcn/ui-примитивы. Утилиты — только семантические
  (`bg-background`, `text-muted-foreground`, `border-border`); сырые hex/oklch
  в компонентах запрещены.
- Токены — в `src/app/styles/main.css` (`:root` + `@theme inline`); новый
  токен добавляется туда, а не в компонент.
- Общие классы склеиваются через `cn` (`common/libs/cn.ts`), не шаблонными
  строками вручную.
- shadcn-компоненты копируются в `common/ui` и адаптируются под токены; новые
  зависимости (Radix и т.п.) добавляются только под конкретный примитив.
- Никаких UI-китов (MUI/Chakra/Mantine/Ant/Bootstrap) и CSS-in-JS
  (styled-components/emotion/linaria) — lint `no-restricted-imports`.

## 9. Доступность (a11y)

- Один `h1` на страницу; заголовки по порядку; layout даёт `<header>`, `<nav
  aria-label>`, `<main id="main">` и skip-link.
- Интерактив — нативный (`button` с `type`, `a`/`Link` для навигации); клики на
  `div` запрещены (`jsx-a11y` правила).
- Формы: каждый input связан с label; ошибки — рядом с полем и объявляются.
- Асинхронные состояния объявляются: спиннер — `<output>`/`role="status"`,
  ошибка — `role="alert"`.
- Изображения с `alt`, иконки-декорации — `aria-hidden`.
- Фокус видим (`focus-visible:ring-*`), клавиатурная навигация проверяется в
  Playwright.

## 10. Ошибки, границы и загрузка

- Границы ошибок — route-level `errorElement` в `app/router.tsx`
  (`AppErrorPage`, обычная функция). Классы не нужны: React Router рендерит
  `errorElement` сам; `react/prefer-function-component` не отключаем.
- Ошибки ниже layout ловит вложенный pathless-route, чтобы shell (header/nav/
  skip-link) оставался на месте; падение самого layout обрабатывает
  `AppShellErrorPage` со своим `<main id="main">`.
- Ошибка показывается через `common/ui/error-state` с действием восстановления
  (retry/back). Стек и внутренние детали не показываем.
- Suspense: использовать по мере появления lazy-роутов; fallback — на уровне
  роута, не вокруг каждого компонента. Пока данные грузятся явным состоянием
  (`Spinner`), Suspense не обязателен.
- Пустые состояния — `EmptyState` с объяснением, что делать дальше.

## 11. Формы (с T6.3)

- Значения формы — локальный state компонента; валидация входа — Effect Schema
  (та же схема, что у контракта), декодирование перед отправкой.
- Ошибки сервера маппятся на поля; общие — в `ErrorState`/`alert`.
- submit-кнопка с `type="submit"`; во время отправки — disabled + спиннер.

## 12. `common/ui` — правила

- Только презентационные примитивы: props in / events out, никакой
  бизнес-логики, fetch, роутинга, знания о контрактах.
- Только Tailwind-токены и `cn`; максимум один файл на примитив;
  `index.ts` запрещён.
- Хуки — только презентационные (`useState` для disclosure и т.п.), без
  эффектов с I/O.
- Variants — через `cva`; тип варианта экспортируется (`BadgeVariant`).
- Один примитив = одно место; дублирующиеся кнопки в фичах запрещены.

## 13. `common/config` — правила

- Чистый TS: env-парсинг, route-константы, app-константы. Никаких React
  компонентов/хуков, импортов из `modules`/`pages`/`app`/`common/ui`.
- Никаких side effects на import: env читается лениво функцией
  (`getWebEnv()`), валидация — при первом использовании (fail fast).
- Секреты в браузер не попадают: только `VITE_*`, только публичные значения.
- `common/libs` — каркас-агностичные функции без React (`cn`, `formatDateTime`).

## 14. Тесты

- Unit/component — Vitest 5 + RTL, колокейтед `src/**/__tests__/*.test.{ts,tsx}`,
  окружение `jsdom`, setup — `vitest.setup.ts`.
- Проверяем поведение через роли/лейблы (`getByRole`, `getByLabelText`), а не
  CSS-классы и не внутренности. Минимум состояний: loading / empty / error /
  data (для списков), retry.
- HTTP мокается на границе модуля (`vi.mock("@/modules/http")`), не через
  подмену `fetch` в компонентных тестах; сам `modules/http` тестируется
  отдельно с моком глобального `fetch`.
- Playwright (`e2e/`): smoke-сценарии на маршрут против
  `mock-config-server` через `VITE_API_BASE_URL` (не `page.route`); проверяем
  заголовки, landmarks, переходы, состояния loading/empty/error/data и
  create→in-progress→done. CI-джоба `web-e2e` ставит Chromium и гоняет
  `pnpm e2e:web`. Политика границ — [`TESTING.md`](TESTING.md): typed fake для
  unit, mock-сервер для e2e, contract guard для payload'ов.
- `pnpm test:web` дополнительно прогоняет `test:architecture`: фикстуры
  доказывают, что линтер реально ловит `function C()`, `FC`, глубокий импорт,
  `../`, `fetch` вне `modules/http`.
- Тесты не содержат `any`, не мокают то, что не является границей, и не
  проверяют реализацию (snapshot'ы UI не используем).
- Для файлов в `__tests__/` `import/no-relative-parent-imports` выключен: тест
  лежит в подпапке модуля и импортирует его внутренности относительно; правило
  архитектуры на тесты не распространяется.

## 15. Лимиты и линт

- 300 строк/файл, 80 строк/функция, complexity 10, depth 3, params 3,
  statements 15, вложенные колбэки 3 (`max-lines`, `max-lines-per-function`,
  `complexity`, `max-depth`, `max-params`, `max-statements`,
  `max-nested-callbacks`).
- `typescript/no-explicit-any`, `no-non-null-assertion` — error.
- `Object.freeze` для констант не используем: readonly-тип + `as const` дают
  тот же контракт без лишнего шума (`ROUTES = { ... } as const`).
- Ноль warning'ов (`scripts/lint-gate.mjs`); allowlist только для
  `effecttsgo(unstable-api-usage)`.
- Формат — oxfmt; после правки `pnpm check:file <path>`.
- Type-aware правила oxlint настроены, но неактивны без `oxlint-tsgolint` —
  follow-up, отдельным тикетом.

## 16. Матрица enforcement

| Правило | Где |
|---|---|
| arrow-only компоненты, no classes | `react/function-component-definition`, `react/prefer-function-component` |
| no `FC`/`forwardRef` | `typescript/no-restricted-types`, `no-restricted-imports` |
| hooks | `react/rules-of-hooks`, `react/exhaustive-deps` |
| no fetch вне http | `no-restricted-globals` (off только в `modules/http`) |
| один HTTP-путь | `no-restricted-imports` (axios/ky/got/…) |
| FEOD-границы | `no-restricted-imports` per-layer overrides |
| alias вместо `../` | `import/no-relative-parent-imports` |
| UI-киты/CSS-in-JS | `no-restricted-imports` |
| a11y | `jsx-a11y/*` |
| токены/утилиты | review + `common/ui` rules выше |
| ACL, состояние, тест-качество | review (Spec/Standards) |

`no-restricted-imports` продублирован по слоям: oxlint не наследует настройки
правила между overrides, поэтому у `common`, `modules`, `pages` и
`common/config` свои полные списки. При изменении паттернов обнови все копии
(инвариант проверяется `test:architecture` для ключевых границ); follow-up —
структурный плагин.

## 17. Follow-up (не в T6.1)

- `@o-feod/oxlint-structure-plugin` вместо самописных `no-restricted-imports`
  (оценка в отдельном тикете; конфиг не мигрируем).
- `oxlint-tsgolint` + `--type-aware` для `no-floating-promises`,
  `no-unsafe-*`; сейчас правила инертны.
- `@worca-next/contracts/types` subpath и запрет value-импорта Effect в web,
  чтобы убрать Effect runtime из бандла (сейчас ~142 KB gzip).
- Suspense/lazy-роуты и code splitting по страницам.

## 18. Чек-лист «добавляю модуль/страницу»

1. `modules/<Name>/index.ts` с минимальным public API.
2. Внутри: `<entity>.ts` (клиентский тип), `to-<entity>.ts` (ACL),
   `use-<entity>.ts` (server state), `<Component>.tsx` (UI).
3. Никакого `fetch` вне `modules/http`; контракт декодируется на границе.
4. Стили — семантические токены; переиспользуемые примитивы — в `common/ui`.
5. a11y: роли, заголовки, `type` у кнопок, aria для async-состояний.
6. Тесты: состояния через RTL, границы — через `vi.mock`; e2e-сценарий, если
   появился маршрут.
7. `pnpm check:file` на изменённых файлах, затем `pnpm verify`.
