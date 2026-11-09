# worca-next

Private rewrite of [worca-cc](https://github.com/SinishaDjukic/worca-cc): a
deterministic multi-agent pipeline product (backend, CLI, web UI).

**Status:** P2 walking skeleton — contracts, graph domain, PGlite/PG repository and
Effect `HttpApi` server with tests. Coding standard and research: `docs/standards/`.

## Stack (pinned)

- **Effect TS 4.1.2** — HttpApi, CLI, Schema, SQL (backend + CLI)
- **Postgres dialect:** PGlite locally (`@effect/sql-pglite`), PostgreSQL hosted (`@effect/sql-pg`)
- **React 19.3.1 + Vite 8.3.6 + TypeScript 7.0.2 + shadcn/ui**
- **Tests:** Vitest 5.1.0 + `@effect/vitest`, Playwright 1.65.0, Stryker 10.1.1
- **Lint/format:** oxlint 1.92.0, oxfmt 0.77.0
- **Runtime:** Node 24 LTS (`.nvmrc`); package `engines` stays `>=22.19`; **pnpm** 10.33

## Layout

```
apps/server      Effect HttpApi + WebSocket + static UI (walking skeleton now)
apps/cli         effect/cli CLI (`worca`: version/help/health/identity, T4.1)
apps/web         React 19 + Vite 8 + shadcn/ui (planned, P6)
packages/contracts  Effect Schema: API, events, file formats, ids, errors
packages/domain     pure domain: graph validation, run entity/policy
packages/db         Postgres/PGlite layers, migrations, repositories
packages/parity     old-vs-new comparators (graph differential works)
packages/engines    EngineAdapter port + deterministic mock (T5.1); real adapters T5.2/T5.4
```

## Read first

- `docs/modernization/MODERNIZATION_BRIEF.md` — approved plan (phases, risks, gates)
- `docs/modernization/CONTRACTS.md` — baseline contracts (465 routes, 75 tables, CLI, formats)
- `docs/modernization/PARITY_HARNESS.md` — how equivalence is proven
- `docs/modernization/STATUS.md` — current progress
- `docs/standards/CODING_STANDARD.md` — accepted coding standard
- `docs/standards/research/` — billing-service and worca-next/bankai research

## License

MIT. See `NOTICE` for attribution to worca-cc (MIT) and the
code-modernization methodology (Apache-2.0).
