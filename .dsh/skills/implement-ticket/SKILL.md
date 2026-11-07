---
name: implement-ticket
description: "Execute one ticket from docs/plan/TICKETS.md atomically: worktree, branch, TDD, self-check, two-axis review, Sych, pull request. Use when asked to implement a specific ticket id."
whenToUse: "Implementing a ticket from the backlog or a single scoped task that must end in a reviewable PR."
metadata:
  adapted_from: "mattpocock/skills engineering/implement (MIT)"
  runtime: "DeepSeek Harness"
---

# Implement one ticket, atomically

One ticket = one worktree = one branch = one PR. Never commit to `main`.

## 1. Read the ticket

Open `docs/plan/TICKETS.md`, find the ticket id. Restate its scope, acceptance
criteria, parity evidence and dependencies. If the ticket is ambiguous, ask
before editing (see `AGENTS.md` → Think Before Coding).

## 2. Isolate

```sh
git fetch origin
git worktree add ../worca-next-<ticket> -b <type>/<ticket>-<slug> origin/main
```

Work only inside that worktree. If a dependency ticket is not merged yet, stop
and report it — do not build on an unmerged branch.

## 3. Implement with TDD

- Contracts first (Effect Schema in `packages/contracts`), then domain, then
  adapters/API — respect the dependency rule of `docs/standards/CODING_STANDARD.md`.
- Write the failing test first where practical; keep files small (80-line
  functions, 300-line files).
- Run `pnpm verify` regularly; fix continuously, not at the end.
- Do not add speculative abstractions (Simplicity First).

## 4. Self-check

```sh
pnpm verify
pnpm exec sych review --repo . --base origin/main --head HEAD --models fake --format markdown
```

## 5. Two-axis review (required)

Invoke the `review-change` skill on `origin/main...HEAD` with the ticket text.
Two fresh subagents run in parallel:

- **Standards** — against `docs/standards/CODING_STANDARD.md`, `AGENTS.md`, ADRs;
- **Spec** — against the ticket: nothing missed, no scope creep, nothing wrong.

Fix every real finding; for false positives put the reason in the PR body.

## 6. Pull request

```sh
gh pr create --base main --head <branch> \
  --title "<ticket>: <title>" \
  --body "<what/why>, ticket id, review summary (Standards/Spec), Sych verdict and gaps"
```

Wait for green CI and the Sych comment. Merge only when both are clean
(`gh pr merge --squash --delete-branch`), then remove the worktree. Never bypass
hooks; never merge red CI.
