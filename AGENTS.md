# Agent instructions — worca-next

## Before writing Effect code

This repository uses the Effect TypeScript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect APIs and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.

## After editing any file

Run the format+lint check on the file you just changed (never the whole repo):

```sh
pnpm check:file <path/to/file>
```

It runs `oxfmt --write` on that file and `effect-tsgo oxlint` on it. Lefthook
(`lefthook.yml`, installed by `pnpm install`) repeats the check on staged files
and runs typecheck + Effect diagnostics before a push, so nothing formatted or
unlinted slips into a commit.

Note: the DeepSeek Harness has no native post-edit hook plugin today; this
script + `AGENTS.md` convention is the equivalent, with the git hook as the
safety net.

## Review with Sych before every push

1. Run `sych review --repo . --base origin/main --head HEAD --models fake --format markdown`
   (free, no model calls); with a configured profile use `--models cheap_api`.
2. Read every finding and every UNKNOWN obligation: fix a real problem, explain
   a false positive in the PR, and report coverage gaps as gaps.
3. Put the verdict and the open gaps into the pull request description.

## Repo rules

- Pinned versions only; no floating `latest`.
- Contracts live in `packages/contracts` (Effect Schema), not Zod.
- `tsc`/`effect-tsgo` strict; no `any` without a written reason.
- Tests: Vitest 5 (`@effect/vitest` for Effect code), Playwright for UI,
  Stryker for mutation testing of critical modules.

## Imports and aliases

Cross-package imports use the workspace package names (`@worca-next/contracts`,
`@worca-next/domain`, `@worca-next/db`). They resolve three ways and must stay in
sync: pnpm workspaces, `tsconfig.base.json` `paths`, and `vitest.config.ts`
`resolve.alias`. Add a new package to all three.
