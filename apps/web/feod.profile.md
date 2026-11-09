---
feod-profile: 1
---

# FEOD profile — apps/web

> Overrides the defaults of the feod skill. This file is the project-specific
> contract; the skill itself is never edited. To change it, re-run the init flow.

| Parameter | Value |
|-----------|-------|
| modification | base |
| multiapp | no |
| framework | react (spa, vite) |
| srcRoot / alias | src / @ |
| layers | app, pages, modules, common, global |
| pages | keep |
| modulePages | yes |
| fileBasedRouting | no (manual router in `src/app/router.tsx`) |
| privatePageModules (`pages/_name/`) | allow |
| common.allowIndex | false |
| modules.allowDeepImports | false |
| singleFileModules | no |
| transitModules | none |
| uiKit | `common/ui` (project override, see notes) |
| layouts | app only |
| ioc | required for cross-module links |
| ddd | no |
| lint | oxlint (wired: `.oxlintrc.json` override `apps/web/**` + `scripts/check-architecture.mjs`) |

## Project notes

- **`common/ui` is a project override.** FEOD lists a design system in `common` as
  an anti-pattern; the user explicitly requires `common/ui` (shadcn-based shared
  primitives) next to `common/config` (pure app configuration), mirroring
  YeaHub's `src/shared/{ui,config,libs}` layout. Keep both small and dumb; move an
  entity to a module as soon as it gains behaviour.
- `common` also holds `libs/` (framework-agnostic helpers: `cn`, `formatDateTime`).
  `assets/` appears only when the first asset is needed.
- `modules/http` is the only place that calls `fetch`; it decodes wire payloads
  with the frozen `@worca-next/contracts` Effect Schema and exposes a small
  public API (`fetchRuns`, `fetchHealth`, `HttpError`).
- Each domain module maps wire DTOs to client types in an anti-corruption adapter
  (`modules/runs/lib/to-run.ts`); UI layers never import contract/wire types.
- Component style: arrow functions only, no `React.FC`, no `forwardRef` (see
  `docs/standards/FRONTEND_STANDARD.md` §4).
- Shared React hooks come from `@siberiacancode/reactuse`; custom hooks are
  reserved for domain behaviour (`model/use-runs.ts`).
- `@/` is resolved by `tsconfig.json#paths` and Vite 8 `resolve.tsconfigPaths`
  (no `vite-tsconfig-paths` dependency); oxlint reads the same tsconfig.

## Module internal layout (MANDATORY, see FRONTEND_STANDARD §2.1)

Modules are folders, never flat file lists:

```
modules/<module>/
  index.ts    # public API only
  model/      # hooks/controllers/state + browser-effect modules (no JSX)
  containers/ # smart components (domain props, call model/)
  presentational/ # dumb components (props/slots only, no hooks/fetch)
  lib/        # pure helpers + ACL mappers (no React)
  __tests__/  # colocated tests
```

Dumb reusable primitives/shells live in `common/ui` (e.g. `Field`, `Textarea`,
`Table`); module-specific dumb parts live in the module's `presentational/`.
`apps/web/scripts/check-architecture.mjs` fails on flat module roots and on
hooks outside `model/`.
