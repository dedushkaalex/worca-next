---
name: review-change
description: "Two-axis review of a branch or PR diff: Standards (does the code follow this repo's documented coding standard?) and Spec (does it implement the ticket/plan faithfully, with nothing missed?). Runs both axes as parallel fresh subagents and reports them side by side. Use before opening a PR, when reviewing a branch, or when a ticket claims to be done."
whenToUse: "Reviewing work before a pull request, checking that a ticket/plan was implemented completely, or reviewing someone else's branch. Not for reading code for understanding."
metadata:
  adapted_from: "mattpocock/skills engineering/code-review (MIT)"
  runtime: "DeepSeek Harness (subagent tool, fresh context per axis)"
---

# Two-axis review (Standards + Spec)

A change can pass one axis and fail the other:

- follows every standard but implements the wrong thing → **Standards pass, Spec fail**;
- does exactly what the ticket asked but breaks the project's conventions →
  **Spec pass, Standards fail**.

Report them separately and never rerank one against the other.

## 1. Pin the fixed point

Default base is `origin/main`; otherwise use what the user/ticket says (commit,
tag, branch). Verify it and that the diff is non-empty:

```sh
git fetch origin
git rev-parse <base>
git diff --stat <base>...HEAD
git log <base>..HEAD --oneline
```

`<base>...HEAD` is three-dot: compare against the merge-base.

## 2. Identify the spec source

In this order:

1. The ticket id in the branch name / commit messages / PR body
   (`docs/plan/TICKETS.md`, or a GitHub issue created from it).
2. The ticket text passed by the user.
3. If nothing exists, tell the user; the Spec axis then reports "no spec available".

## 3. Standards sources (always include)

- `docs/standards/CODING_STANDARD.md` (canonical)
- `AGENTS.md` (workflow, Effect rules, imports)
- `docs/adr/**` (accepted decisions and their Enforcement sections)
- `docs/review/REVIEW_INFRA.md` (Sych policy)
- tooling configs: `.oxlintrc.json`, `.oxfmtrc.json`, `tsconfig.base.json`,
  `lefthook.yml`, `.github/workflows/ci.yml`

Tooling enforces: formatting, lint rules, size/complexity limits, **imports inside
`packages/domain`**, type errors, that tests pass. It does **not** enforce the
`api → application → domain` order across the repo, and it cannot tell whether
tests cover the new behaviour. So: do not report what `pnpm verify` blocks;
do report layering breaches outside `packages/domain`, missing/weak tests for new
behaviour, unclear naming, duplication, wrong abstraction, contract drift, docs
that no longer match.

## 4. Spawn both axes in parallel, fresh context

Use the `subagent` tool twice in the same message (fresh context; do not use a
forked context — the axes must not see each other). Reviewers are **read-only**:
they report, they never edit.

**Standards subagent** prompt: diff command, commit list, the standards file
paths above, and the smell baseline (below). Ask for, per file/hunk: (a) a
documented-standard violation with the rule quoted; (b) a baseline smell as a
*judgement call* with the hunk quoted. Under 400 words.

**Spec subagent** prompt: diff command, commit list, the ticket/spec text. Ask
for: (a) requirements missing or partial; (b) out-of-scope behaviour; (c)
requirements that look implemented but wrong. Quote the spec line for each.
Under 400 words.

### Smell baseline (Fowler, refactoring ch.3 — judgement calls only)

Mysterious Name · Duplicated Code · Feature Envy · Data Clumps · Primitive
Obsession · Repeated Switches · Shotgun Surgery · Divergent Change · Speculative
Generality · Message Chains · Middle Man · Refused Bequest. A documented repo
standard overrides the baseline.

## 5. Aggregate

Present exactly two sections:

```md
## Standards
<verbatim or lightly cleaned report>

## Spec
<verbatim or lightly cleaned report>

Summary: Standards — N findings (worst: …); Spec — M findings (worst: …).
```

Do not merge, rerank, or pick a single winner across axes. Then hand the findings
to the implementer: fix real problems; for false positives, put the reason in the
PR. A missing spec is a finding of the Spec axis, not a reason to skip it.

## 6. Machine gates are separate

This review is human-style judgement. It does **not** replace:

- `pnpm verify` (typecheck, zero-warning lint gate, Effect diagnostics, tests);
- Sych (`sych review … --models fake`, CI job) — verdict and gaps go in the PR.
