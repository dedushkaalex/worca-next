---
name: review-advisors
description: >-
  Run the environment/frontend/backend advisor pass over a completed change:
  six narrow review prompts (FE: Explicitness/Modularity/Testability,
  BE: Explicitness/Modularity/Testability). Advisors produce evidence-backed
  advisory notes only — they never block a merge and never request a general
  refactor. Use after the two-axis review (review-change) and before Sych when
  the change touches apps/web (frontend advisors), packages/*/apps/server
  (backend advisors), or both.
---

# Review advisors

Adapted from the `omp-pocket` advisor pouch (private prior art:
https://github.com/dedushkaalex/omp-pocket — FE advisor prompts, model roles,
advisor roster). We keep the spirit: **advisory, evidence-backed, narrow**, and
add symmetric backend advisors for the Effect/DDD code.

## When to run

Run the advisor pass once per branch/PR, after `review-change` (Standards + Spec)
has been addressed and before Sych, only over the **completed** change
(`git diff origin/main...HEAD`).

- Change touches `apps/web/**` → run the three `fe-*.md` advisors.
- Change touches `packages/{contracts,domain,db,parity}/**` or `apps/server/**`
  → run the three `be-*.md` advisors.
- Both → run all six.

## How to run (Lead or ticket owner)

For each advisor, spawn one **fresh** subagent (no Lead history), read-only,
with the prompt file as its task. Use the same diff/fixed point for all of them
and run them in parallel:

```
subagent(
  description="FE advisor: explicitness",
  prompt="Read <repo>/.dsh/skills/review-advisors/advisors/fe-explicitness.md and apply it to the diff `git -C <worktree> diff origin/main...HEAD` for ticket <T>. Read-only. Report only evidence-backed advisory notes in the requested format (max 3), or exactly NO_FINDINGS.",
  provider="opencode-go", model="deepseek-v4.1-flash", reasoning_effort="high")
```

Model roles (from the prior-art config, mapped to what this profile serves):
`advisor` = deepseek-v4.1-flash @ high (cheap, narrow); escalate a note only if
two advisors disagree. Advisors are advisory by design — do not use a slower
model for them; the deterministic gates (pnpm verify, parity, Sych, CI) carry
the blocking authority.

## Output contract

Each advisor returns at most 3 notes, each as:

`location → rule + its basis (doc/contract/behaviour) → concrete violation path or cost of the hidden agreement → minimal fix`

Rules:
- no style/format findings (oxlint/oxfmt own that);
- no general refactors, no "add DI/FSD/ADR everywhere";
- no duplicate of another advisor's scope;
- if there is no concrete basis and consequence → `NO_FINDINGS`;
- advisory severity is not a merge blocker; the Lead decides which notes become
  follow-up tickets.

Record the advisor pass in the PR body: `Advisor pass: FE (3/3) + BE (3/3) —
notes: <n>, follow-ups: <list|none>`.

## Files

`advisors/fe-explicitness.md`, `fe-modularity.md`, `fe-testability.md`,
`be-explicitness.md`, `be-modularity.md`, `be-testability.md`.
