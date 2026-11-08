# Review advisors (FE + BE)

Advisory review pass that complements `review-change` (Standards + Spec) and the
deterministic gates (`pnpm verify`, parity probes, Sych, CI). Adapted from the
`omp-pocket` frontend advisor pouch (three FE prompts + advisor roster/model
roles) and extended with symmetric backend advisors for Effect/DDD code.

## Roster

| Advisor | Scope | Prompt |
|---|---|---|
| FE: Explicitness | `apps/web` — states/transitions, data ownership, outcomes, module links | `.dsh/skills/review-advisors/advisors/fe-explicitness.md` |
| FE: Modularity | `apps/web` — FEOD boundaries, common/ui vs common/config, abstraction cost | `.../fe-modularity.md` |
| FE: Testability | `apps/web` — infra coupling, substitution points, behaviour tests | `.../fe-testability.md` |
| BE: Explicitness | `packages/*`, `apps/server` — lifecycle/invariants, ownership, typed errors, boundaries | `.../be-explicitness.md` |
| BE: Modularity | `packages/*`, `apps/server` — DDD direction, rule duplication, leaky layers | `.../be-modularity.md` |
| BE: Testability | `packages/*`, `apps/server` — Effect Layers, PGlite/Clock/Random injection | `.../be-testability.md` |

## Model roles

| Role | Model | Reasoning | Use |
|---|---|---|---|
| `advisor` | `opencode-go / deepseek-v4.1-flash` | high | all six advisors, one fresh subagent each |
| `review` | `opencode-go / deepseek-v4.1-flash` | max | `review-change` axes (already in use) |

Advisors are deliberately cheap and narrow. They never block a merge; the
merge gate stays with the deterministic checks + Sych + integrator protocol.

## Rules

- Run only over the completed diff `origin/main...HEAD`, not intermediate steps.
- One fresh read-only subagent per advisor, all in parallel (see the skill).
- Max 3 notes per advisor; format: location → rule + basis → violation/cost →
  minimal fix.
- No style/format notes (oxlint/oxfmt), no blanket DI/FSD/ADR demands, no
  general refactors, no duplication across advisors.
- `NO_FINDINGS` is a valid result. Advisory notes become follow-up tickets at
  the Lead's discretion; they do not reopen a merged PR.
- Record the pass in the PR body.

## Prior art / optional deterministic gate

`omp-pocket` pairs the advisor prompts with **Easement** — a SCIP-based import
graph checker (`easement.yml`, exit 0/1/2) that enforces architecture
deterministically. We do not install it yet (needs SCIP indexers + glibc
releases); our FEOD boundaries are enforced by oxlint `no-restricted-imports`
and `import/no-relative-parent-imports`. Evaluating Easement for `apps/web` is
a separate follow-up ticket.
