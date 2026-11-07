# worca-next

Private rewrite of [worca-cc](https://github.com/SinishaDjukic/worca-cc): a
deterministic multi-agent pipeline product (backend, CLI, web UI).

**Status:** P0 complete (contracts + parity harness spec), P1 next. The plan,
decisions, baseline contracts and proof methodology live in `docs/modernization/`.

## Stack (pinned)

- **Effect TS 4.1.2** — HttpApi, CLI, Schema, SQL (backend + CLI)
- **Postgres dialect:** PGlite locally (`@effect/sql-pglite`), PostgreSQL hosted (`@effect/sql-pg`)
- **React 19.3.1 + Vite 8.3.6 + TypeScript 7.0.2 + shadcn/ui**
- **Tests:** Vitest 5.1.0 + `@effect/vitest`, Playwright 1.65.0, Stryker 10.1.1
- **Lint/format:** oxlint 1.92.0, oxfmt 0.77.0
- **Runtime:** Node 24 LTS; **pnpm** 10.33

## Layout

```
apps/server      Effect HttpApi + WebSocket + static UI
apps/cli         effect/cli (bin: worca)
apps/web         React 19 + Vite 8 + shadcn/ui
packages/contracts  Effect Schema: API, events, file formats
packages/core       graph, scheduler, executor, run state machine
packages/db         Postgres/PGlite schema, migrations
packages/engines    claude/codex/copilot/cursor adapters + mock
packages/parity     old-vs-new comparators
```

## Read first

- `docs/modernization/MODERNIZATION_BRIEF.md` — approved plan (phases, risks, gates)
- `docs/modernization/CONTRACTS.md` — baseline contracts (465 routes, 75 tables, CLI, formats)
- `docs/modernization/PARITY_HARNESS.md` — how equivalence is proven
- `docs/modernization/STATUS.md` — current progress

## License

MIT. See `NOTICE` for attribution to worca-cc (MIT) and the
code-modernization methodology (Apache-2.0).
