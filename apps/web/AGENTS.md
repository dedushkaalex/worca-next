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

## Commands

```sh
pnpm dev:web          # vite dev server, port 5175 (from repo root)
pnpm typecheck:web
pnpm test:web         # vitest + RTL + architecture check
pnpm build:web
pnpm e2e:web          # playwright, API mocked with page.route (CI job web-e2e)
pnpm check:file apps/web/src/... # format + lint the file you touched
```

The architecture check (`apps/web/scripts/check-architecture.mjs`) proves that
the component-style and FEOD-boundary rules fire; if you change those rules,
update its fixtures.
