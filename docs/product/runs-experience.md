# Runs experience — jobs, screens, acceptance criteria

Product spec for the first usable milestone (**M1**): one developer on one machine, a
mock engine, no auth, web client (`apps/web`) + HTTP API on the same local server.

Fixed by this document: jobs to be done, the state vocabulary the UI may show, the exact
data each screen may render, and testable acceptance criteria. It does **not** design the
visual layer (see `docs/design/`) and does not invent API fields: everything a criterion
depends on is mapped to `packages/contracts` or marked as a gap with an owner ticket.

Inputs: `docs/plan/TICKETS.md` (Epics 3–6), `docs/modernization/CONTRACTS.md`,
`docs/domain/run-lifecycle.md`, `packages/contracts/src/{run,project,errors,graph}.ts`,
legacy flows `/home/alexxuss/coding/worca-cc` (read-only).

## 1. Jobs to be done

| ID | When | The person wants to | Success looks like | M1 support |
|---|---|---|---|---|
| R1 | I have a task to hand to a pipeline | start a run from the web or the CLI and know it was accepted | I see the new run's id and `waiting`/`starting` immediately; nothing ambiguous about whether it started | web form + `worca run` |
| R2 | a run is live | see at a glance whether it is progressing or stuck | status word updates without manual reload, and the page never shows a stale state as if it were live | polling; live WS is T3.5 |
| R3 | a run is live | inspect what the run is doing | prompt, status, times; logs/step activity are a known gap (G7/G8) | detail (partial) |
| R4 | a run is live or parked | stop it, so it does not consume work or money | one confirmed action, a new status, and the old run never resurrects | web `cancel` (CLI `worca stop` after M1) |
| R5 | a run finished | confirm the outcome and find the run again later | terminal status, finish time, stable id and URL | list + detail |
| R6 | a run failed | retry the same task | a **new** run with the same prompt; the failed run stays as evidence | "Retry" = create new run |
| R7 | I work in a terminal | script the same operations and read results from JSON | stable `--json` shapes and documented exit codes | `run`, `runs list`, `runs show`, `graph validate` |

Anti-jobs (explicitly not M1): compare runs, edit workflows, browse artifacts, answer
mid-run questions from the web, group/label runs, share with others.

## 2. The state model the UI must honour

The nine stored statuses are the only words a run may be described by
(`RUN_STATUSES` in `packages/contracts/src/run.ts`; table and invariants in
`docs/domain/run-lifecycle.md`). The UI must not store or invent a status, and must not
display legacy words (`queued`, `running`, `ready`, `stopped`).

| status | word in UI | meaning | terminal | list treatment |
|---|---|---|---|---|
| `waiting` | Waiting | created, not started (schedule/queue/manual) | no | normal row, not "live" |
| `starting` | Starting | engine picked it up, work not running yet | no | live dot |
| `working` | Working | the pipeline runs | no | live dot; poll |
| `needs-you` | Needs you | the run asked the person a question | no | attention badge; poll |
| `paused` | Paused | parked by a person or a guardrail, resumable | no | parked badge, no live dot |
| `interrupted` | Interrupted | stopped mid-run, resumable | no | parked badge, no live dot |
| `done` | Done | finished successfully | yes | settled |
| `failed` | Failed | finished with an error | yes | settled, emphasised |
| `cancelled` | Cancelled | cancelled before finishing | yes | settled, muted |

Rules derived from the domain (not new product rules):

1. **Terminal immutability** — `done`/`failed`/`cancelled` accept no event; a UI that
   offers an action on a terminal run is wrong.
2. **Liveness** — `starting`, `working`, `needs-you` are live (`LIVE_STATUSES`).
   M1 uses polling while at least one visible run is live (3 s while the page is visible,
   backing off while the tab is hidden — D3); polling stops when no visible run is live.
3. **Derived presentation is allowed only as a mark** (a dot, a badge), never as a
   replacement word: the word is always the status.

### Action availability (M1)

Grounded in `TRANSITION_TABLE` (`packages/domain/src/runs/lifecycle.ts`). M1 exposes two
actions; the rest are gaps, not hidden features to fake.

| action | allowed from | endpoint | M1 |
|---|---|---|---|
| Cancel run | `waiting`, `starting`, `working`, `needs-you`, `paused`, `interrupted` | `POST /api/runs/:id/cancel` → `200` + `RunDto`; `409 CONFLICT` on an illegal transition (`RunTransitionError`) — and the same 409 with a "retry" message when the compare-and-set loses to another writer (re-read the run; T3.2, D2) | yes |
| Retry (new run, same prompt) | `done`, `failed`, `cancelled` (offered for `failed`; others optional) | `POST /api/runs` (`CreateRunInput`) | yes |
| Pause | `starting`, `working`, `needs-you` | not in API | gap G5 |
| Resume | `paused`, `interrupted` | not in API | gap G5 |
| Answer question | `needs-you` | not in API | gap G6 |
| Inspect logs / steps | any | not in API/contracts | gaps G7, G8 |

Cancel from `waiting` is legal in the domain and must be offered; a run cancelled straight
from `waiting` has no `startedAt`/`finishedAt` — the detail screen must render that
without inventing times.

## 3. Field map — what the UI may render

Wire shape: `RunDtoSchema` (`packages/contracts/src/run.ts`). Wire keys are camelCase
exactly as in the contract (`createdAt`, `updatedAt`, `startedAt`, `finishedAt`); the DB
columns are snake_case and never leak into the DTO. Optional bookends are **omitted** when
absent (the server maps `undefined` away), never sent as `null`.

| field | type | used for | note |
|---|---|---|---|
| `id` | branded string (UUID from server) | row key, URL `/runs/:id`, "copy id" | no pattern contract; clients must not parse it |
| `prompt` | non-empty string | row title (first line), detail title/body | the only human label a run has in M1 |
| `status` | `RunStatus` | status word, badge, filter, action availability | 9 values, see §2 |
| `createdAt` | `DateTimeUtc` | newest-first sort, row "created", detail | server sorts; client must not re-sort differently |
| `updatedAt` | `DateTimeUtc` | "updated" line, staleness signal | advances on every transition |
| `startedAt?` | `DateTimeUtc` | duration, "started" line | absent for `waiting`/cancelled-from-waiting |
| `finishedAt?` | `DateTimeUtc` | duration, "finished" line | absent until terminal of a started run |

### Data gaps (must not be fabricated; each names an owner ticket)

| gap | needed for | M1 behaviour | owner |
|---|---|---|---|
| G1 `title` | real run title (legacy had one) | show first line of `prompt`; no `--title` | deferred (D1) — contract growth follow-up on T3.2/T3.9, outside M1 |
| G2 `project` / `workspace` | grouping, "Project" field | not shown; the list is global | deferred (D1) — contract growth follow-up on T3.2/T3.9; T3.3 API |
| G3 `engine` / `mock` | "which engine ran this" | not shown; mock selection follows G10/D5 | deferred (D1) for display; mock behaviour per D5/T3.2/T5.1 |
| G4 `workflow` / `workflowName` | "what graph ran" | not shown; `worca run` accepts no `--workflow` | deferred (D1) — contract growth follow-up on T3.2/T3.9; T3.4 API |
| G5 control endpoints | Pause/Resume, "needs you" answering | actions absent | new ticket (T3.10 proposal) |
| G6 ask/answer contract | question text, answer submit | `needs-you` is a word only; no question surface | T3.5/T5.x |
| G7 run logs | "what is it doing" | not shown; no log endpoint is planned yet (CLI `worca logs` is post-M1 and needs one) | T4.2 + an API decision |
| G8 lifecycle events / step progress | timeline, stage bar, "N executions" | detail shows only the three bookends; no stage/step view | T3.9 proposal; T5.x for steps |
| G9 list query (`status`, `limit`, `cursor`) | filter/pagination without fetching everything | M1 renders the full list the API returns and filters client-side; a cap/pager arrives with T3.8 (G11) | T3.8 proposal |
| G10 `CreateRunInput.mock` is decoded but ignored by the P2 handler | selecting the mock engine | **frozen (D5): no silent ignore.** T5.1's mock executor honours `mock`; until it lands the API rejects an unsupported `mock` with a typed `422` in the unified envelope (the `CONFLICT`-style code is added to `API_ERROR_CODES` by T3.2 as part of this decision) and creates nothing. The form hides the control until the round-trip is real (S3-5). | T5.1 + T3.2 acceptance |
| G11 counts / pagination / total | "showing X of Y" | no count is shown | T3.8 |
| G12 identity / instance | "which server am I talking to" (footer) | optional; `GET /api/identity` is T3.1 | T3.1 |

## 4. API dependency map

Current server on `main` (`apps/server/src/api/*.ts`): `GET /api/health`, `POST /api/runs`,
`GET /api/runs`, `GET /api/runs/:id`; `GET /api/identity` is T3.1, still in review, so it
must not be a hard dependency of any M1 screen criterion.
Error body is the one envelope `{ error, message?, code? }` with
`BAD_REQUEST`/`FORBIDDEN`/`NOT_FOUND`/`CONFLICT`/`UNPROCESSABLE`/`INTERNAL` (`packages/contracts/src/errors.ts`).

| UI need | endpoint | status | gap |
|---|---|---|---|
| create run | `POST /api/runs` → `RunDto` | exists (contract `CreateRunInput`) | `mock` not honoured (G10) |
| list runs | `GET /api/runs` → `RunDto[]`, newest-first | exists | no filter/limit/cursor (G9) |
| read one run | `GET /api/runs/:id` → `RunDto` / 404 envelope | exists | — |
| cancel | `POST /api/runs/:id/cancel` | T3.2 | frozen (D2): `200` + authoritative `RunDto`; `404` unknown; `409 CONFLICT` on an illegal transition (`RunTransitionError`) — never `204` |
| live updates | WS event contract | T3.5 (planned) | M1 polls instead |
| event timeline | `GET /api/runs/:id/events` | not planned | T3.9 proposal (needs a persisted event contract) |

M1 rule: the UI calls only endpoints that exist **on the branch it ships from**; a screen
criterion that needs a planned endpoint is accepted only after that endpoint's ticket is
merged and its tests are green.

## 5. Screens and acceptance criteria

Routes are client-side; deep links must survive a page reload in dev and in the built app
(Vite history fallback; static serving is T6.1/T7.2).

### S1 — Runs list (`/runs`)

Layout responsibilities (visual detail: `docs/design/runs-ui.md`): page title "Runs", one
primary action "New run", the list. No filters UI beyond status in M1 (G9); no bulk actions.

**Render**

- [ ] **S1-1** Given ≥1 run, when the page loads, then each row shows: status word with a
  non-colour mark, the prompt's first line (single line, ellipsis, full prompt in a
  tooltip/title), and a time derived from `createdAt`. Depends: `id`, `status`, `prompt`,
  `createdAt`.
- [ ] **S1-2** Rows are ordered newest-first by `createdAt`, ties broken the same way as
  the server (`id` descending). The client must not re-sort by a different rule.
  Depends: `createdAt`, `id`; server contract `runs-repository` `ORDER BY created_at DESC,
  id COLLATE "C" DESC`.
- [ ] **S1-3** All nine statuses render distinctly by word and by a non-colour mark
  (icon/glyph or shape) — colour alone never carries the state.
- [ ] **S1-4** `updatedAt` is shown as "updated <relative>" and is not confused with
  creation; a run whose `status` is non-terminal shows a live affordance (e.g. breathing
  dot) only when it is in `LIVE_STATUSES`; `waiting`/`paused`/`interrupted` do not.

**States**

- [ ] **S1-5 Loading** While the first fetch is in flight the page renders its frame
  (title, action) and a list placeholder that keeps the layout height stable; the list
  region is `aria-busy="true"`. A skeleton shimmer is not required and motion is governed
  by the reduced-motion rules.
- [ ] **S1-6 Empty** `GET /api/runs` returns `[]`: show one sentence, e.g. "No runs yet.",
  plus one quiet action that opens `/runs/new`. No table headers with zero rows.
- [ ] **S1-7 Error** Fetch fails (network error, non-2xx, malformed body): show the
  envelope's `error` sentence (fallback: "Could not load runs."), do not clear the page
  frame, and offer "Retry" which refetches. `code` is used only for behaviour, never shown
  raw: `NOT_FOUND` is treated as an error here (list endpoint has no 404).
- [ ] **S1-8 Partial/refresh** A background refetch that fails while rows are already
  shown keeps the rows and shows a non-blocking "Could not refresh." notice; it must not
  replace content with the error state.
- [ ] **S1-9 Polling** While at least one visible run is live, the list refetches every
  **3 s** when the page is visible (D3); while the tab is hidden the timer is paused or
  backed off, and the page refetches once on return to visible. Polling stops when no
  visible run is live. A poll must not move keyboard focus, scroll position, or selection.

**Interaction & keyboard**

- [ ] **S1-10** Each row is one link/button following `/runs/:id` (not a `div` with a
  click handler); no nested interactive elements inside the row.
- [ ] **S1-11** The list is a single Tab stop with roving focus: ↑/↓ (and J/K) move
  between rows, Enter opens the focused row, Home/End move to first/last. Arrow/letter
  movement must not fire while a text field or a dialog is focused.
- [ ] **S1-12** `N` (or the visible "New run" action) links to `/runs/new`; the action is
  reachable by Tab in document order and is the first focusable element after the page
  heading. The destination route and form are T6.3a's (chained after this ticket); this
  ticket owns the list side of the navigation contract.
- [ ] **S1-13** Focus-visible outline is present on rows and actions; removing the outline
  fails the ticket.
- [ ] **S1-14** The page has one `main` landmark and an `h1` ("Runs"); status changes
  after a refetch are announced through a polite live region at most once per change.
- [ ] **S1-15 Filter (client-side in M1)** A single status filter (the one narrowing control
  M1 has, G9) shows only runs whose `status` equals the choice; "All" restores the full
  list. Filtering never refetches and never re-sorts; the filtered-empty state says
  `No runs with status "<word>".` and offers "Clear filter", not the first-run empty
  state. The filter is a keyboard-reachable control (native select or a menu with the nine
  statuses). The server query replaces it in T3.8 without changing visible behaviour.

**Responsive**

- [ ] **S1-16** At 320px width and 200% zoom there is no horizontal page scroll: the row
  meta wraps or truncates; the primary action stays reachable.

### S2 — Run detail (`/runs/:id`)

Layout responsibilities: header (back to Runs, prompt title, status word + mark,
timestamps), actions (Cancel / Retry per §2), body (prompt text, ids, times).
Tabs/artifacts/logs are **not** M1 (G7, G8).

**Render**

- [ ] **S2-1** Given an existing id, when the page loads, then the header shows the status
  word, the prompt (title = first line; full text in the body), `createdAt`, and
  `updatedAt`; `startedAt`/`finishedAt` are shown when present and omitted (not "—") when
  absent. Depends: all `RunDto` fields.
- [ ] **S2-2** Duration is derived from the available bookends: `finishedAt - startedAt`
  when both exist; `now - startedAt` while live; `now - createdAt` for a `waiting` run;
  never shown for a run with no bookends (cancelled-from-waiting).
- [ ] **S2-3** The id is shown and copyable; copy uses the full id (no truncation in the
  copied value).
- [ ] **S2-4** The document title (browser tab) names the run and the section, e.g.
  `Run <first 8 of id> · Worca`; it updates after navigation and on terminal transition.
- [ ] **S2-5** The prompt is rendered as text (never HTML/Markdown script), preserving line
  breaks; a very long prompt is readable without horizontal scroll.

**Actions**

- [ ] **S2-6 Cancel** Shown only when `status` ∈ {`waiting`, `starting`, `working`,
  `needs-you`, `paused`, `interrupted`}. It asks for confirmation (dialog with role
  `dialog`, Esc cancels, initial focus on the safe choice), then calls
  `POST /api/runs/:id/cancel`. On `200` the response body is the authoritative updated
  `RunDto` (D2) and the page renders it directly (`cancelled`); a missing body would be a
  contract violation, not a reason to refetch silently. Depends: T3.2 endpoint.
- [ ] **S2-7 Cancel conflicts** If the server answers `409 CONFLICT` (an illegal
  transition — the run settled meanwhile; `RunTransitionError`), the dialog closes, a
  notice "This run already finished." shows, and the page refetches instead of repeating
  the action.
- [ ] **S2-8 Cancel errors** `404 NOT_FOUND` → show "Run not found." and the not-found
  state; network/500 → keep the dialog's outcome message and allow retry; the button is
  never left disabled.
- [ ] **S2-9 Retry** Shown for `failed` (and optionally `done`/`cancelled`). It creates a
  new run through `POST /api/runs` with the same `prompt`, then navigates to the new
  `/runs/:id`. The old run's status and fields never change; the action is disabled while
  the request is in flight and its failure is shown inline.
- [ ] **S2-10** Actions that are not allowed for the current status are not rendered at
  all (not disabled-with-no-reason); if a disabled state is used, its reason is exposed as
  text/tooltip.

**States**

- [ ] **S2-11 Not found** `404` → "Run not found." + one action back to `/runs`; the page
  keeps its frame; no error toast stack.
- [ ] **S2-12 Loading** frame renders immediately; bookends are not filled with fake
  values; `aria-busy` on the content region.
- [ ] **S2-13 Polling** While the status is live, refetch every **3 s** with the page
  visible, backing off while the tab is hidden and refetching once on return (D3; one
  timer per page); stop at terminal. A poll must not reset scroll, focus, or an open
  dialog.
- [ ] **S2-14 Terminal transition** When polling observes a terminal status, the live
  affordance stops, a polite announcement names the status, and focus is not stolen.
- [ ] **S2-15 Stale/unknown id shape** Any unknown id (including a malformed one) goes
  through `GET /api/runs/:id` and renders the not-found state; the client does not
  pre-validate the id.

**Keyboard**

- [ ] **S2-16** Back link, actions, and content are reachable in document order; Esc
  closes the confirm dialog and returns focus to the Cancel button; the browser back
  button returns to the list, preserving the list's scroll position (list state may be
  kept in the URL or module state).

### S3 — New run (`/runs/new`)

M1 first slice of T6.3: the prompt field, plus the mock toggle **only when it is honoured
end-to-end** (S3-5, G10). Workflow/engine/guardrails controls are not rendered until their
endpoints/contracts exist (G3, G4; T3.4/T5.3).

- [ ] **S3-1** The form has one required field, "What should the run do?", a multi-line
  text input, and a submit "Start run"; it is reachable from the list's primary action and
  from `N`.
- [ ] **S3-2 Validation** Submit with empty/whitespace-only input is refused with an inline
  message ("Enter a task."); no request is sent. The rule is the contract's
  `NonEmptyString` after trimming; no stricter invented maximum. Depends:
  `CreateRunInputSchema.prompt`.
- [ ] **S3-3 Submit** `POST /api/runs` with `{ prompt, mock? }`; while in flight the button
  shows a busy state and cannot double-submit; on success navigate to `/runs/:id`.
- [ ] **S3-4 Errors** `400 BAD_REQUEST` → inline field/error message using the envelope's
  `message` when present; network/500 → error message and the typed text is preserved.
  No success navigation on failure.
- [ ] **S3-5 Mock selector (D5)** A "Mock engine" checkbox (default on) is rendered only
  when `CreateRunInput.mock` is honoured end-to-end by T5.1's executor and T3.2's endpoint.
  Until then it is omitted and the form sends only `prompt`; an explicit `mock: true` the
  server cannot honour is answered with the typed `422`, never silently accepted (the form
  must not offer a control that would produce it).
- [ ] **S3-6 Cancel** A quiet "Cancel" returns to the previous screen (`/runs`), with a
  confirmation only when the prompt is non-empty.
- [ ] **S3-7 Safety** The prompt is sent as JSON and rendered as text on the detail page;
  it is never interpolated into HTML. The field has no autocorrect/spellcheck surprises
  for code-like input (spellcheck off).

## 6. Cross-cutting acceptance

### 6.1 Error handling

The only error body is `ApiErrorEnvelope` (`{ error, message?, code? }`). The UI must:

- show `error` as the human sentence; `message` only as secondary detail when present;
- use `code` for behaviour only (`CONFLICT` → refetch + notice; `NOT_FOUND` → not-found
  state; `BAD_REQUEST` → inline form error; else generic + Retry);
- never show a stack trace, raw HTTP status or internal text (a 500 body carries none);
- log client errors without the prompt text or tokens.

### 6.2 Empty / loading / error matrix

| screen | empty | loading | error | partial |
|---|---|---|---|---|
| `/runs` list | sentence + New run (filtered: `No runs with status "<word>".` + Clear filter) | frame + `aria-busy` placeholder | envelope sentence + Retry | keep rows + notice |
| `/runs/:id` detail | not applicable (404 state) | frame + `aria-busy` | envelope sentence + Retry, 404 has its own state | stale row with notice; no fake fields |
| `/runs/new` | n/a | submit busy | inline message; input preserved | n/a |

Each state is a real rendered state in a test (not just a code branch): M1 ships
component/route tests for all four cells per screen it owns (T6.2a/T6.2b/T6.3a).

### 6.3 Accessibility (WCAG 2.2 AA baseline)

- [ ] **A11Y-1** One `main` landmark per page; one `h1`; headings descend without skips.
- [ ] **A11Y-2** Every interactive element is a native control (button/link/input) or has
  the right role, an accessible name, and a visible focus indicator.
- [ ] **A11Y-3** Status is never conveyed by colour alone; the status word is text and the
  mark differs in shape/glyph as well.
- [ ] **A11Y-4** Live status changes are announced politely; no announcement on initial
  render; no repeated announcements from identical poll results.
- [ ] **A11Y-5** Contrast: body text ≥ 4.5:1, large text ≥ 3:1, UI marks/borders ≥ 3:1
  against their background (the T6.1 design tokens; the token file is `docs/design/tokens.json`
  once the design task lands).
- [ ] **A11Y-6** Focus is not trapped (dialogs are the only trap, Esc closes); after
  navigation and dialog close, focus lands on a sensible element, not `<body>`.
- [ ] **A11Y-7** `prefers-reduced-motion` removes every non-essential animation; the live
  affordance becomes static.
- [ ] **A11Y-8** 200% zoom and 320px reflow: no clipped content, no horizontal page
  scroll; touch targets ≥ 44×44 CSS px where practical.
- [ ] **A11Y-9** Relative times have an accessible absolute form (`title`/`<time datetime>`
  with ISO), so a screen reader user can resolve "3m ago".

### 6.4 Copy, formatting, safety

- UI copy is English (product decision; legacy had English UI copy too). One sentence per
  state; no "Oops!", no exclamation marks, no blame.
- Times: relative ("3m ago") + absolute via `title`/`<time datetime>`; the API sends UTC
  ISO; format in the user's locale without changing the stored value.
- The prompt is untrusted text: render as text, truncate only visually, never inject.
- No token, instance secret, or server path is rendered in the UI.

## 7. Traceability

Ticket IDs with an `a`/`b` suffix and T6.8 are **proposals** from
`docs/product/priorities.md` (the T6.2a/T6.2b split, the T6.3a slice, plus the four new
tickets T3.8/T3.9/T4.7/T6.8); they are not yet rows in `docs/plan/TICKETS.md`.

| criterion | contract fields | endpoint | ticket |
|---|---|---|---|
| S1-1, S1-2, S1-4 | `id,status,prompt,createdAt,updatedAt` | `GET /api/runs` | T6.2a, T6.1 |
| S1-3 | `status` (9 `RUN_STATUSES`) | — | T6.2a, T6.8 |
| S1-5…S1-9 | — | `GET /api/runs` | T6.2a |
| S1-10…S1-16 | `status` (filter) | — | T6.2a, T6.8 |
| S2-1…S2-5 | all `RunDto` | `GET /api/runs/:id` | T6.2b |
| S2-6…S2-10 | `status`; `CreateRunInput.prompt` | cancel (T3.2), create | T6.2b, T3.2 |
| S2-11…S2-16 | — | both | T6.2b |
| S3-* | `CreateRunInput`, `ApiErrorEnvelope` | create | T6.3a, T6.8 |
| A11Y-* | — | — | T6.2a/b, T6.8 |

## 8. Out of scope (M1) and frozen decisions

Out of scope: workflow editor/canvas, chat, settings, schedules, artifacts/diff viewer,
logs pane, labels/groups, multi-user, hosted mode, dark/light theming beyond tokens,
Playwright visual parity (T6.7 later), real engines (mock only).

**Frozen decisions (Lead, 2026-11-08).** These are binding for M1 tickets; changing one is
a contract change, not an implementation choice.

| id | decision | where encoded |
|---|---|---|
| D1 | M1 stays on today's `RunDto` (prompt + status + bookends). Contract growth (title/project/engine/cost) is deferred — recorded as T3.2/T3.9 follow-ups, not expanded now. | G1–G4, S1-1, S2-1 |
| D2 | `POST /api/runs/:id/cancel` → **`200` + `RunDto`** (authoritative state); illegal transition → `409 CONFLICT` (`RunTransitionError`); a lost compare-and-set → the same `409 CONFLICT` with the retry message (client re-reads). Never `204`. | §2 action table, §4, S2-6, S2-7 |
| D3 | M1 uses polling: **3 s** while the page is visible, backoff/pause while hidden; WS/events deferred to T3.9/T3.5 and are not an M1 gate. | §2 liveness, S1-9, S2-13 |
| D4 | Event persistence is **not** M1; the detail shows the three bookends only. T3.9 remains the follow-up. | G8, S2-2, §4 |
| D5 | `CreateRunInput.mock` is never silently ignored: T5.1's mock executor honours it; until then the API rejects an unsupported `mock` with a typed `422` (envelope; code added by T3.2) and creates nothing. | G10, S3-5 |

Remaining implementation choices (not product contracts): exact component structure,
copy punctuation, and the polling constant's injection point for tests.
