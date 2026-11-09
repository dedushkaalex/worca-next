# Agent instructions — worca-next

## Task workflow: worktree → branch → TDD → verify → review-change → Sych → PR → merge

Implement one ticket at a time with the **`implement-ticket`** skill; it encodes
the steps below.

Every task from `docs/plan/TICKETS.md` is executed **atomically**:

1. **Worktree.** Never work in the main checkout and never on `main`:
   ```sh
   git fetch origin
   git worktree add ../worca-next-<ticket> -b <type>/<ticket>-<slug> origin/main
   ```
   e.g. `git worktree add ../worca-next-t1.2 -b feat/t1.2-loop-rules origin/main`.
2. **Work and commit in that worktree.** One ticket = one branch = one PR; do not
   mix tickets in a branch. Keep the change surgical (see below).
3. **Self-check, then two-axis review, then Sych — in that order. The ticket
   owner (implementer teammate or the Lead) runs the review; the Lead is not a
   per-PR reviewer by default.**
   ```sh
   pnpm verify
   # then invoke the `review-change` skill on origin/main...HEAD with the ticket text
   pnpm exec sych review --repo . --base origin/main --head HEAD --models <profile> --format markdown
   ```
   `review-change` runs the Standards and Spec axes as two **fresh subagents**
   (definition: the skill, one source). Fix every real finding; explain false
   positives in the PR body. This requires the harness delegation cap
   `subagent.maxDepth >= 2` (implementer at depth 1 spawns depth-2 reviewers);
   if your session reports "remaining levels 0", ask the Lead to raise it —
   do not skip the review. Run Sych **after** the review fixes so its verdict
   describes the code that actually ships. Address every Sych finding the same
   way. A configured real profile is required for useful Sych reviews;
   `--models fake` still proves the harness but leaves obligations `UNKNOWN`.
4. **Open the pull request** against `main` and put the ticket id, the Sych
   verdict and the open gaps into the description:
   ```sh
   gh pr create --base main --head <branch> --title "<ticket>: <title>" --body "<body>"
   ```
5. **Sych reviews the PR.** CI runs the advisory Sych job in addition to the local
   review. Wait for green CI; read the Sych comment.
6. **Merge only when** CI is green and the Sych verdict has no unresolved blocking
   finding (or each one is answered in the PR). Squash merge and delete the branch:
   ```sh
   gh pr merge --squash --delete-branch
   ```
7. **Clean up:** `git worktree remove ../worca-next-<ticket>` (the branch is gone).

Never push to `main` directly, never force-push a shared branch, never merge with
red CI, and never bypass hooks with `--no-verify`.

## Review agents (two axes, required)

`review-change` (`.dsh/skills/review-change`) is the review gate before every PR.
**Ownership:** the ticket owner runs it (implementer teammate, or the Lead when
the Lead is the implementer). The Lead does not re-run per-PR two-axis reviews;
the Lead checks the review evidence and the final diff, and the integrator
enforces the CI/Sych/head-on-main gates. The two axes run as two **fresh**
subagents in parallel and are reported separately:

- **Standards** — `docs/standards/CODING_STANDARD.md`, `AGENTS.md`, ADRs. Skips
  what tooling blocks (format, lint, size, imports inside `packages/domain`),
  reports judgement calls (naming, duplication, abstraction, contract drift) and
  things tooling does **not** enforce (the `api → application → domain` order,
  test quality).
- **Spec** — the ticket in `docs/plan/TICKETS.md`: missing/partial requirements,
  scope creep, implemented-but-wrong.

Never merge the two verdicts. Machine gates (`pnpm verify`, Sych, CI) are
separate and also required. Delegation depth comes from the DSH host setting
`subagent.maxDepth` (Plugins → Subagent → Limits, default 1 → set 2), so a
teammate at depth 1 can spawn its two depth-2 reviewers.

## Review advisors (FE + BE, advisory)

After `review-change` is addressed and before Sych, run the advisor pass from
`.dsh/skills/review-advisors` over the completed diff: three frontend advisors
for `apps/web` changes and three backend advisors for `packages/*` +
`apps/server` changes (six if both). Each advisor is one fresh read-only
subagent with its prompt file; model role `advisor` (deepseek-v4.1-flash,
high). Advisors return at most 3 evidence-backed notes (location → rule + basis
→ violation/cost → minimal fix) or `NO_FINDINGS`; they never block a merge and
never request a general refactor. Record the pass in the PR body; the Lead
turns accepted notes into follow-up tickets. Prior art and roster:
`docs/review/ADVISORS.md`.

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
and runs `pnpm verify` before a push, so nothing formatted or unlinted slips into
a commit.

Note: the DeepSeek Harness has no native post-edit hook plugin today; this
script + `AGENTS.md` convention is the equivalent, with the git hook as the
safety net.

## Review with Sych before every push

1. Run `sych review --repo . --base origin/main --head HEAD --models fake --format markdown`
   (free, no model calls); with a configured profile use `--models cheap_api`.
2. Read every finding and every UNKNOWN obligation: fix a real problem, explain
   a false positive in the PR, and report coverage gaps as gaps.
3. Put the verdict and the open gaps into the pull request description.

## Think Before Coding

- State material assumptions when they affect the implementation.
- If a request has multiple plausible interpretations, clarify the intended outcome before editing.
- Surface meaningful tradeoffs instead of silently choosing a risky direction.
- Ask only when the answer cannot be inferred from local context and a wrong assumption would be costly.

## First Principles

- Start from the user's actual goal and observable success criteria, not from an assumed implementation.
- Identify the core facts, constraints, data shapes, invariants, and ownership boundaries before choosing a solution.
- Fix root causes, not symptoms. If only a symptom can be changed, say so.
- Prefer the smallest change that directly satisfies the underlying requirement.
- Do not copy an existing pattern blindly when the pattern does not fit the problem's facts.
- Separate facts from assumptions. Treat uncertain assumptions as risks, not as conclusions.
- When tradeoffs exist, reason from constraints: correctness, user impact, maintainability, performance, security, and reversibility.
- Verify behavior at the boundary the user cares about, not just by inspecting code.

## Simplicity First

- Write the minimum code that solves the requested problem.
- Do not add speculative features, abstractions, configuration, or flexibility.
- Do not add defensive handling for scenarios the system cannot realistically reach.
- If a solution becomes much larger than the problem suggests, simplify before continuing.

## Surgical Changes

- Touch only the files and lines needed for the user request.
- Match the surrounding style, naming, structure, and framework conventions.
- Do not refactor, reformat, or "improve" unrelated code.
- Clean up imports, variables, functions, files, and tests made obsolete by your own change.
- Mention unrelated dead code or issues when useful, but do not remove them unless asked.
- Every changed line should trace back to the current request.

## Goal-Driven Execution

- Convert the task into concrete success criteria before implementing.
- For bug fixes, reproduce or reason precisely about the failure before changing behavior.
- For new behavior, verify the expected path and relevant edge cases.
- For multi-step work, keep a short plan and update it as the work progresses.
- Finish by running the most relevant available checks, or clearly state why they could not be run.

## Frontend module layout (apps/web, MANDATORY)

`modules/<module>/` is a folder with fixed subfolders — never flat files. This is a
project override of FEOD's generic `ui/`: modules use `containers/` (smart) and
`presentational/` (dumb), while `common/ui` stays the cross-module dumb kit:

```
modules/<module>/
  index.ts        # public API only (re-exports)
  model/          # hooks, controllers, state, polling/effect helpers — no JSX
  containers/     # smart components: domain props, calls model/ hooks
  presentational/ # dumb components: props/slots only, no hooks/effects/fetch
  lib/            # pure helpers + wire→client ACL mappers — no React
  __tests__/      # colocated module tests
```

- **Dumb vs smart.** A dumb component is a shared layout/shell in `common/ui`
  (e.g. `Field`/`Textarea`/`Table` primitives and any slot-based shells) that
  carries almost no logic; concrete forms in their own modules stay smart and
  pass their fields through slots. A module-local presentational component
  whose only input is props goes to `presentational/`; if two modules need it, it moves
  to `common/ui`.
- **Hooks live in `model/`**, one hook per file (`use-<thing>.ts`), tests next
  to the module. `containers/` may call hooks, never define them.
- `lib/` is pure (no React, no side effects): ACL mapping (`to-run.ts`),
  formatting, predicates, sorting.
- Deep imports into a module are forbidden; only `index.ts` is public
  (`apps/web/scripts/check-architecture.mjs` also enforces the folder layout).
- The canonical rule with examples is `docs/standards/FRONTEND_STANDARD.md`
  §2.1 — read it before adding files to `apps/web/src/modules/**`.

## Local CI gate (when GitHub Actions is unavailable)

GitHub Actions for this private repo is metered; when included minutes or the
spending limit block it, every job fails in seconds without starting. The local
gate runs the same checks on this machine:

```sh
pnpm ci:local                 # verify + web e2e + Sych (base: origin/main)
pnpm ci:local -- origin/main  # explicit Sych base ref
```

- It runs `pnpm verify`, `pnpm e2e:web`, then `scripts/review-sych.sh` (real
  Sych profile; keys from `~/.config/sych/env` or the environment).
- Sych's DB/artifacts stay under `.tools/sych-data` / `.tools/sych-config`, not
  `$HOME` (a read-only `HOME` must not break it); `SYCH_DATABASE_URL` /
  `SYCH_CONFIG` provided by the caller win over the shared env file.
- `PLAYWRIGHT_BROWSERS_PATH` defaults to `.tools/ms-playwright`.
- Local-gate merges are Lead-approved exceptions only when CI is unavailable;
  record the evidence (verify/e2e/Sych verdict at the head) in the PR.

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
