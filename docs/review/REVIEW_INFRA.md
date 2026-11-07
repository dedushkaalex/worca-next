# Review infrastructure

Decision: [Sych](https://github.com/bondiano/sych) (Apache-2.0) as the review
engine, plus the repo's own CI. We work in the DeepSeek Harness, so the review
gate runs in three layers.

## Layers

### 1. Local gate (DeepSeek Harness)

Before every push/PR, the agent runs a Sych review over the branch diff:

```sh
sych db migrate
sych review --repo . --base origin/main --head HEAD --models fake --format markdown
```

- `--models fake` costs nothing and proves the harness; obligations stay
  `UNKNOWN` by design (a fake adapter assesses nothing).
- With a real profile (`--config ~/.config/sych/sych.yaml --models cheap_api`)
  the review makes bounded, budgeted model calls and produces findings.
- Findings are handled, never ignored: fix, or explain as a false positive in
  the PR; coverage gaps are reported as gaps, not as "no problems".

### 2. CI gate (GitHub Actions)

- `.github/workflows/ci.yml` — typecheck (tsc 7), lint (oxlint), format check
  (oxfmt), tests (vitest), build. Active once `pnpm-lock.yaml` exists (P1).
- `.github/workflows/sych-review.yml` — Sych CLI on every PR, markdown result
  posted as one sticky comment. Advisory (`continue-on-error`) until Sych is
  > = 1.0 and a real-model profile is configured.

### 3. Self-hosted GitHub App (later)

`sych serve` (image `ghcr.io/bondiano/sych:0.2.0`) with PostgreSQL storage,
verified webhooks and a `/v1` API. Deferred until the repo has code and we
decide model budgets; it needs public TLS and a GitHub App registration.

## Risks (Sych is v0.2.0, first public release)

- No prebuilt release assets for v0.2.0 yet: CI builds from the pinned tag with
  Rust 1.94.1 (~minutes, cached). Re-pin when archives appear.
- Before 1.0, CLI flags, JSON documents and the database schema may change
  between minor versions — pin the tag and the version in CI.
- The deterministic core makes the verdict stable for the same facts, but real
  model answers are not deterministic; `--models fake` measures the harness,
  not review quality.
- Fake reviews report `UNKNOWN`/`NOT_ASSESSED` obligations; that is expected,
  not a failure.

## Policy

- PRs require green CI. Sych is advisory but its findings must be addressed or
  answered in the PR description.
- Secrets never enter the repo: `SYCH_OPENROUTER_API_KEY` only from CI secrets
  or the local shell; `.psych-data/`, `.sych-output/` are gitignored.
