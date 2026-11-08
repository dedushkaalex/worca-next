# Runs UI — the three flows

Three end-to-end flows for the Runs surfaces. Every step maps to an existing endpoint and to the
`RunDto` fields only; nothing here assumes a backend capability that is not in
`packages/contracts/src/run.ts`. Gaps are named, not papered over. IA: [runs-ui.md](./runs-ui.md).

Lifecycle truth ([run-lifecycle.md](../domain/run-lifecycle.md)): the client **never** moves a run;
it only renders the status the API returns. The transition table belongs to the domain, not to the UI.

```
waiting ──start──▶ starting ──progress──▶ working ──finish──▶ done
   │                   │                    │ ├──ask────▶ needs-you ──answer──▶ working
   │                   ├──pause──▶ paused ──┴──resume──▶ working
   │                   └──interrupt──▶ interrupted ──────▶ working
   └──cancel──────────▶ cancelled      any live ──fail──▶ failed
```

## Flow A — First run: empty state → create → first progress

**Goal:** a person with zero runs sees the empty state, starts a run, and lands on it.
**Entry:** `/runs`, `GET /api/runs` → `200 []`. **Exit:** the browser is on `/runs/:id` with status
`waiting` or later, and the list is not empty. **Tickets:** T6.1 (list, empty state, CTA), T6.2
(detail), T6.3 (New run form).

| # | Where | Person sees | Action / request | State after |
|---|---|---|---|---|
| A1 | `/runs` | `No runs yet.` + `Start a run and its progress will appear here.` + primary `New run` + quiet `Refresh` (the EmptyState `secondaryAction`) | — | empty, `h1` present, no table, no toolbar |
| A2 | same | focus lands on the page `h1` → `New run` | `Enter` on `New run` | New run form opens (dialog) |
| A3 | form | `New run` title, one field `Prompt` (textarea), `Start run` (primary), `Cancel` (quiet) | type a prompt | `Start run` enabled only when `prompt.trim() !== ""` |
| A4 | form | submit in flight | `POST /api/runs { prompt }` | button pending: `Spinner` + `aria-busy`, submit disabled, `Cancel` still works (it closes; the request is not cancelled) |
| A5 | form → detail | response `200` `RunDto` (`status: "waiting"`) | navigate `replace` to `/runs/<id>` | detail page starts in `waiting`, polling at 3s |
| A6 | detail | `◌ Waiting` + `Updated just now` | poll `GET /api/runs/:id` | status changes only when the API says so |
| A7 | detail | list behind is stale by design | `New run` kept in the page head | back to `/runs` refetches the list |

**Form rules**

- `Prompt` is `CreateRunInputSchema.prompt: NonEmptyString`: whitespace-only must not enable submit.
  The contract sets no maximum length — the UI does not invent one; the textarea scrolls.
- Errors stay **in the form**, never navigate away:
  - `400 BAD_REQUEST` → inline field error `Enter a prompt to start a run.` + the field is focused;
    the typed text is preserved.
  - network / `500` → `ErrorState` inside the dialog: `Could not start the run.` + `Nothing changed.`
    + `Try again` (re-submits the same prompt) + `Cancel`. The text is preserved.
- No optimistic row in the list: the run appears only when the API returns it (no invented status).
- Double submit is guarded client-side only (button disabled while in flight). There is no
  idempotency key in the contract — a retried POST after an unknown outcome may create two runs
  (risk R2). If that happens the list simply shows both; the UI offers no delete in v1.

**Empty-state copy decisions**

- One sentence of what is missing, one sentence of what will happen, one quiet action. No
  illustration, no second CTA, no product tour.
- `Refresh` is a quiet secondary action so the page is usable if the first load raced a deploy.

## Flow B — Run in progress: live / refetch

**Goal:** while a run is non-terminal the person can watch it change, or leave and come back, without
the UI lying about freshness. **Entry:** any non-terminal `status`. **Exit:** the run reaches
`done` / `failed` / `cancelled`. **Depends on:** polling only — there is no push channel (G6).

| Status | Dot | Detail page | List row | Polling |
|---|---|---|---|---|
| `waiting` | hollow neutral | `Waiting` + `Created <time>`; detail note `Waiting to start.` | section `Waiting` | 3s |
| `starting` | live, pulse | `Starting` + `Started <time>` | `Running` | 3s |
| `working` | live, pulse | `Working` + `Started <time>` + `Duration —` | `Running` | 3s |
| `needs-you` | attention `?` | `Needs you` + note `This run is waiting for an answer.` | `Needs you` (oldest first) | 3s |
| `paused` | filled neutral | `Paused` + note `Paused.` | `Recent` | 3s |
| `interrupted` | filled neutral | `Stopped` + note `Stopped before finishing.` | `Recent` | 3s |
| `done` | success | `Done` + `Finished <time>` + `Duration` | `Recent` | **stopped** |
| `failed` | danger `!` | see [Flow C](#flow-c--run-failed-error--retry) | `Recent` | **stopped** |
| `cancelled` | hollow neutral | `Cancelled` + `Finished <time>` (`—` when cancelled before it started) | `Recent` | **stopped** |

The status column uses the stored/API names; the UI word for `interrupted` is **Stopped** (Lead
decision 2026-11-08) — the badge and the status line never print `interrupted`.

Intervals: a **run detail** polls every 3s while its status is non-terminal; the **runs list**
refreshes every 5s while any visible row is non-terminal (both pause on a hidden tab). Details are
specified in [runs-ui.md](./runs-ui.md#polling-contract-only-live-mechanism-available).

**Transition rendering:** when a poll returns a different `status`, the word, dot and tone swap with a
`change` 200ms fade (no slide, no flash of the whole page); the `aria-live="polite"` region says
`Run status changed to <label>.` It announces **at most once per change** — a repeated poll with the
same status announces nothing.

**Freshness rules (truthfulness)**

- The only freshness claim is `Updated 12s ago` derived from `updatedAt`, plus a quiet
  `Refreshed at 14:02` in the meta line. No "Live", no pulsing "connected" badge, no fake progress
  bar: `RunDto` has no progress field (G5).
- Poll failure: keep the last good data, show the banner `Live updates paused — retrying…` +
  `Retry now`, back off 3→6→12→30s, reset on success. Never replace data with an error page while a
  good snapshot exists.
- Hidden tab: no polling. On return, one refetch if the last success is older than the interval; the
  page then behaves as if freshly loaded (no animation for intermediate statuses — jump to the
  current one and announce once).
- Manual `Refresh` cancels the pending timer, fetches, and restarts the timer; the button shows a
  spinner only while that request is in flight.

**Actions while in progress:** none that change the run — `Cancel`, `Pause`, `Resume`, `Stop` have
no endpoints (G4). The page therefore offers `Refresh`, `Copy run ID`, `New run` and, for
`needs-you`, **no** answer affordance (the ask contract does not exist yet). A dead or disabled
"Answer" button is forbidden.

## Flow C — Run failed: error + retry

**Goal:** a failed run is explained honestly and the person can try again without losing context.
**Entry:** a poll (or a page load) returns `status: "failed"`. **Exit:** a new run is created
(`POST /api/runs`) or the person leaves. **Tickets:** T6.2.

| # | Where | Person sees | Action / request | Result |
|---|---|---|---|---|
| C1 | detail / list | `Failed` in `danger` tone, `!` dot; list moves the row to `Recent` | — | polling for that run stops |
| C2 | detail | facts card: `Status Failed`, `Finished <time>`, `Duration <value>`; note `This run failed.` — no invented reason, because `RunDto` has none (G3) | — | truthful, may feel thin: accepted gap |
| C3 | detail | `Retry` (primary, appears only here) + `Copy run ID` | click `Retry` | — |
| C4 | detail | `Retry` pending: spinner inside the button, `aria-busy`, button disabled, no page-level spinner | `POST /api/runs { prompt: run.prompt }` — the prompt comes from the loaded `RunDto` (`RunDto.prompt`), verbatim | new `RunDto` |
| C5 | detail → new detail | inline confirmation on the new page: `role="status"` line `New run started.` (no self-link — the person is already on the new run); navigate to `/runs/<newId>` (the T6.3 toast later replaces the line, same words) | — | new run starts at `waiting`; the failed run stays untouched |
| C6 | list | two rows: the old `failed`, the new `waiting` | — | history preserved |

**Retry rules**

- Retry is **create**, not mutate: it never reuses the id, never flips the old row to `waiting`
  (there is no such endpoint, and rewriting history would lie).
- The original prompt is resent verbatim. No silent edits, no re-asking for input.
- Disabled while the POST is in flight; if it fails, the detail page stays and shows
  `Could not start the run.` + `Try again` + `Nothing changed.` (the old run is still failed).
- No automatic retry, no retry loop, no backoff scheduler: one click = at most one run.
- From the **list**, a failed row opens the detail; there is no inline retry in v1 (one place per
  action). If the list should grow a row `…` menu (T6.2+), `Retry` and `Copy run ID` are its items.

**Failure taxonomy the UI can distinguish**

| Signal | UI |
|---|---|
| `status: "failed"` from a successful `GET` | run failed — Flow C |
| `404 NOT_FOUND` on `GET /api/runs/:id` | `Run not found.` + `Back to runs` (not a run failure) |
| `500 INTERNAL` / network on `GET` | load error — `Could not load this run.` + `Try again` |
| `400`/`500` on `POST /api/runs` | form error inside Flow A/C4 — never a status change |

## Risks

| # | Risk | Mitigation in design |
|---|---|---|
| R1 | `GET /api/runs` returns every run; client-side filtering degrades near ~500 rows | 25 rows per section, virtualisation deferred; G1 to be fixed by a list query contract before the list is called "done" |
| R2 | No idempotency key on `POST /api/runs`; a double submit after a timeout can duplicate a run | button disabled while in flight; documented as a backend follow-up |
| R3 | Polling is the only freshness mechanism; server load scales with open tabs | pause on hidden tab; 3s detail / 5s list intervals as defined above; stop at terminal |
| R4 | `Retry` after a long time may not reproduce the failure (prompt unchanged, environment moved) | the UI says `New run started.`, never "retrying the same run"; both rows remain in history |
| R5 | `failed` has no reason to show | C2 states the limitation; `Details` shows only the envelope code |
