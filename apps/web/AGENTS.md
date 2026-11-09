# Frontend agent instructions — `apps/web`

Scope: the React shell (`apps/web/**`). The repo-wide rules stay in the root
`AGENTS.md`; this file adds what is specific to the frontend. The canonical rule
set is [docs/standards/FRONTEND_STANDARD.md](../../docs/standards/FRONTEND_STANDARD.md);
when this file and the standard disagree, the standard wins.

## Structure — FEOD

Layers: `global` (ambient types only) → `common` → `modules` → `pages` → `app`.
Cross-layer imports use the `@/` alias (`@/common/ui/button`,
`@/modules/runs`); in-level and in-module imports are relative. Modules expose a
public API **only** through `modules/<Name>/index.ts`; `common` has no barrels and
no `index.ts`. Pages are thin; `app` owns bootstrap/router/providers/layout/error
boundary. Not enforced by tooling: `common → modules` must go through IoC.

### Module internal layout (MANDATORY)

A module is a folder, never a flat file list:

```
modules/<module>/
  index.ts        # public API only (re-exports)
  model/          # hooks, controllers, state, polling/effect helpers — no JSX
  containers/     # smart components: domain props, call model/ hooks
  presentational/ # dumb components: props/slots only, no hooks/effects/fetch
  lib/            # pure helpers + wire→client ACL mappers — no React
  __tests__/      # colocated module tests
```

- **Dumb vs smart:** a dumb component is a props/slots-only shell (reusable ones
  live in `common/ui`, e.g. `FormLayout` with `title`/`children`/`footer`; login
  and registration forms stay smart in their modules and pass fields via slots).
  Module-local presentational components go to `presentational/`; if two modules need
  one, it moves to `common/ui`.
- **Hooks only in `model/`**, one per file (`use-<thing>.ts`); `containers/` calls them,
  never defines them.
- `lib/` is pure (no React, no side effects): ACL mapping (`to-run.ts`),
  formatting, predicates, sorting.
- Enforced by `apps/web/scripts/check-module-layout.mjs` (via
  `check-architecture.mjs`): flat module roots and hooks outside `model/` fail.
- Canonical rule with examples: `docs/standards/FRONTEND_STANDARD.md` §2.1.

## Components — arrow functions only

```tsx
type RunCardProps = { readonly run: Run }

export const RunCard = ({ run }: RunCardProps) => <article>{run.title}</article>
```

- No `function Name()`, no classes, no `React.FC`/`FC`/`FunctionComponent`/
  `SFC`/`VFC`, no `forwardRef` — React 19 takes `ref` as a normal prop
  (lint: `react/function-component-definition`, `react/prefer-function-component`,
  `typescript/no-restricted-types`, `no-restricted-imports`).
- Declaration order matters: converting to `const` removes hoisting, so keep
  helpers above the component that uses them. The lint rewrite is a suggestion
  (`--fix-suggestions`), never applied automatically.
- Props are typed explicitly; no `any`, no default exports (except a lazy route
  module where the router requires it).

## Hooks

React rules are mandatory (lint: `react/rules-of-hooks`, `react/exhaustive-deps`).
Before writing a custom hook, check the shared hooks library
[`@siberiacancode/reactuse`](https://github.com/siberiacancode/reactuse) — if it
has the hook (`useEvent`, `useDebounce`, `useToggle`, `useIntersectionObserver`,
`useLocalStorage`, …), take it from the library instead of re-implementing it.
Write a custom hook only when the behaviour is domain-specific (`useRuns`) or the
library has no fitting hook, and name it `useX`.

Effects: put state updates in async callbacks or event handlers, not
synchronously in the effect body (`react/set-state-in-effect`); cancel work in
the cleanup with `AbortController`. Keep the React Compiler rules on; the
duplicate compiler hook rules are disabled on purpose (see the frontend standard
and bankai ADR-0005).

## Data and state

- `modules/http` is the **only** place that calls `fetch` (lint:
  `no-restricted-globals`). Components and other modules call its public API.
- Decode every response with the shared Effect Schema contract through the
  canonical JSON codec (`Schema.toCodecJson`), never trust raw JSON.
- Server state lives in a module hook; components receive client `Run` values
  and callbacks as props. Never let a wire DTO (`RunDto`) reach `common/ui`,
  `pages` or another module — map it in `modules/<Name>/<to-entity>.ts`, the
  anti-corruption layer.
- Local UI state (open/closed, draft input) stays in the component that owns it.

## Styling

Tailwind 4 utilities + shadcn/ui primitives from `common/ui`; design tokens live
in `src/app/styles/main.css` under `@theme`. Use semantic utilities
(`bg-background`, `text-muted-foreground`), never raw colours. No UI kits and no
CSS-in-JS (`no-restricted-imports`). Run `pnpm check:file <path>` after edits.

## Mock API (dev/e2e)

E2E and local dev talk to `mock-config-server` (`apps/web/mock-server.config.ts`,
port 5176) through `VITE_API_BASE_URL`; the app has no mock code and no
`page.route` substitution in e2e. Payloads are contract-typed builders guarded by
`apps/web/mock/__tests__/mock-contract.test.ts`. Mock-only control routes live
under `/api/__mock/*`. Never import `mock/**` or `mock-config-server` from
`src/**`; full policy — [docs/standards/TESTING.md](../../docs/standards/TESTING.md).

## Commands

```sh
pnpm dev:web          # vite dev server, port 5175 (from repo root)
pnpm mock:web         # mock API server, port 5176 (root script)
pnpm typecheck:web
pnpm test:web         # vitest + RTL + architecture check + mock contract guard
pnpm build:web
pnpm e2e:web          # playwright against the mock API (CI job web-e2e)
pnpm check:file apps/web/src/... # format + lint the file you touched
```

The architecture check (`apps/web/scripts/check-architecture.mjs`) proves that
the component-style and FEOD-boundary rules fire; if you change those rules,
update its fixtures.
