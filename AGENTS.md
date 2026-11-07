# Agent instructions — worca-next

## Task workflow: worktree → branch → review → PR → Sych → merge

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
3. **Self-check and two-axis review before the PR.**
   ```sh
   pnpm verify                      # typecheck + lint gate + Effect diagnostics + tests
   pnpm exec sych review --repo . --base origin/main --head HEAD --models fake --format markdown
   ```
   With a configured real profile use `--models cheap_api`. Then invoke the
   **`review-change`** skill on `origin/main...HEAD` with the ticket text: two
   fresh subagents review in parallel — **Standards** (coding standard, AGENTS,
   ADRs, judgement calls) and **Spec** (ticket implemented, nothing missed, no
   scope creep, nothing wrong). Fix every real finding; explain false positives
   in the PR body. Address every Sych finding: fix a real problem or explain a
   false positive; report UNKNOWN obligations and coverage gaps as gaps, never
   as "no problems".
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
It runs two **fresh** subagents in parallel and reports them separately:

- **Standards** — against `docs/standards/CODING_STANDARD.md`, `AGENTS.md`, ADRs
  and the tooling configs. Tool-enforced things (format, lint, size, layers,
  types, tests) are not re-reported; it covers naming, duplication, wrong
  abstraction, missing tests, contract drift.
- **Spec** — against the ticket in `docs/plan/TICKETS.md`: requirements missing
  or partial, scope creep, implemented-but-wrong. "No spec available" is itself
  a Spec finding.

Never merge the two verdicts or rerank across axes. The machine gates
(`pnpm verify`, Sych, CI) are separate and also required.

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
