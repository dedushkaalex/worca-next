# CLI journey — `worca run`, `worca runs`, `worca graph validate`

Product spec for the CLI in the first usable milestone (**M1**). It defines the command
surface, flags, output shapes, `--json` contracts and exit codes that the Epic 4 tickets
(T4.1–T4.3, plus the proposed `graph validate`) must satisfy.

The CLI is a **client of the HTTP API**: every read/control path goes through the same
endpoints the web client uses, so the two surfaces cannot disagree. The legacy CLI read
the SQLite store directly and worked with no server; that local-first property is a
**known gap** (G-CLI-1), not a hidden assumption.

Exit codes and `--json` are contracts (`docs/modernization/CONTRACTS.md` §1): a script
must be able to branch on the code and parse stdout without colours or prompts.

The binary is named `worca` (the approved brief's `apps/cli` bin, matching the legacy
binary name and the CLI contract in `docs/modernization/CONTRACTS.md` §1).

## 1. M1 command surface

| command | status | deps |
|---|---|---|
| `worca --version` / `worca version` | M1 | T4.1 |
| `worca --help` / `worca help` | M1 | T4.1 |
| `worca run --prompt …` | M1 | T4.3 + T3.2 + T5.1 |
| `worca runs list` | M1 | T4.2 + T3.2 |
| `worca runs` (bare — legacy parity: same as `list`) | M1 | T4.2 + T3.2 |
| `worca runs show <id>` (legacy alias `worca runs <id>`) | M1 | T4.2 + T3.2 |
| `worca runs help` (also `worca runs --help`) | M1 | T4.2 |
| `worca graph validate <file>` | M1 (new; proposed T4.7) | domain validator; T4.1 |
| `worca runs events <id>` | **implemented (T3.9)**: persisted run timeline with `--after`/`--limit` cursor pagination; `--json` = `RunEventDto[]`; 404 → exit 1 | T3.9 |
| `worca runs pause <id>` / `worca runs resume <id>` | **implemented (T3.10a)**: same shape as `runs cancel`; 200 prints the updated `RunDto`, 404 → exit 1, 409 → exit 1 with the envelope message | T3.10a |
| `worca logs/stop` | Epic 4, after M1. The `worca stop` **verb** is not M1; the only M1 CLI cancel path is the `worca run` Ctrl-C handshake (§3.4) | T4.2 (control endpoints) |
| `worca schedule`, `plugin`, `marketplace`, `models`, `workflow`, `script`, … | later epics | per TICKETS |

Anything not in the table above must fail with exit `2` and a message naming the missing
ticket — never a silent no-op and never a fake success. Per-command `help`/`--help` is
always accepted and exits `0` (§2.2); it is not a missing command.

## 2. Global CLI contract

### 2.1 Streams

- **stdout** carries the command's data only: human tables in human mode, exactly one JSON
  document in `--json` mode. No progress spinners, no warnings, no colours in JSON mode.
- **stderr** carries diagnostics: `worca: <message>` (one line, no stack traces), usage
  hints, and the human rendering of a failed run if it is not part of the data.
- Human output uses colour only when stdout is a TTY; disabled by `--json`, `NO_COLOR`
  (any value), or `TERM=dumb`. Colour never carries meaning by itself.
- Both `--flag value` and `--flag=value` are accepted (legacy parity). Unknown options
  fail on stderr with exit `2`, listing the offending options and `see: worca help`.

### 2.2 Exit codes

The four legacy codes stay; `130`/`143` remain signal exits (legacy documented them too).

| code | meaning | what a script may conclude |
|---|---|---|
| `0` | success: `run` reached `done`, **or** an interactive run parked and the person witnessed it (legacy parity — a pause you watched is not a failure); `runs list/show` read succeeded (even if empty); `graph validate` found no errors; `--help`/`--version` | the requested result exists, or a park was surfaced to the person who can resume it |
| `1` | failure or rejection: run `failed` or `cancelled`; API/network/server error; `show` got `404`; `graph validate` found errors (the workflow is rejected); no server reachable | the operation failed, or the artefact was checked and refused |
| `2` | usage error: unknown flag, missing/conflicting argument, invalid flag value, unreadable/invalid workflow file, unsupported-yet command | nothing was created or read |
| `3` | parked run: in **non-interactive mode** (`--yes`/`--non-interactive`, **or no TTY**) the run settled in `needs-you`, `paused` or `interrupted` — parked, nobody attached to resume it | the run exists and can be resumed later; do **not** read as success |
| `130` | SIGINT: a first Ctrl-C before the run id is printed (nothing to cancel), a second Ctrl-C while cancelling, **or** a cancel request that could not be delivered (the run may still be live) | interrupted by the person; run state unknown — check `worca runs show <id>` if an id was printed, else `worca runs list` |
| `143` | SIGTERM (supervisor stop): after the run id is known a cancel was attempted before exiting; before the id is printed no request is made (§3.4) | stopped by a supervisor |

M1 mapping detail: because M1 has no pause/resume/answer endpoints, `3` is reachable only
when a future executor parks a run; the code is specified now so scripts do not need to
change later (AC-RUN-8 is verified in M1 with a stubbed API returning a parked status — the
mock executor itself never parks). `worca run` with `--json` keeps the same exit codes.

### 2.3 Server discovery and environment

- Base URL resolution (D-CLI-2, frozen): `--api-url <url>` wins, then `WORCA_API_URL`,
  then `http://127.0.0.1:4317` (the server's default `PORT` and the legacy UI's default
  port). Every command that talks to the API accepts `--api-url`.
- A missing/unreachable server is a hard error: stderr
  `worca: no Worca server at <url> (start it first, or set WORCA_API_URL, or pass --api-url)`
  and exit `1`. M1 does **not** auto-start a server.
- A `--api-url` that is not an absolute `http(s)` URL is a usage error (exit `2`) before
  any request is made.
- **AC-ENV-1** `--api-url` overrides `WORCA_API_URL` (precedence covered by a test); a
  non-absolute `--api-url` exits `2` **before any request** (asserted with a stub client);
  an unreachable URL exits `1` with the actionable message; every API-talking command's
  synopsis and flag table lists the flag.
- No auth in M1 (`GET /api/identity` exists but no token is required); instance-token
  support is a later ticket, so the CLI must not send or print secrets.
- `--json` mode must not depend on locale/TZ: timestamps are the API's ISO-8601 UTC
  strings, passed through unchanged.

### 2.4 `--json` rules

1. Exactly one JSON value on stdout (an object or array), followed by one trailing
   newline; nothing else.
2. Keys are the contract's DTO keys, unchanged — no renaming, no re-nesting, no added
   `meta`/`ok` wrapper for DTO payloads (exceptions are stated per command).
3. Optional DTO fields stay **omitted** when absent (matching the API), never `null`.
4. Exit codes are unchanged by `--json`. What `--json` writes to stdout, per outcome:
   - settled run (`done`/`failed`/`cancelled`, exit `0`/`1`) → its **`RunDto`**; a failed or
     cancelled run is data, not an error — the exit code carries the outcome;
   - parked run (exit `3`) → its **`RunDto`**;
   - API/usage error (any exit) → **nothing**; a human line goes to stderr;
   - interrupt exits `130`/`143`, and the "cancel delivered but still non-terminal after
     10 s" exit `1` → **nothing** (no reliable result); stderr carries the message.
   Machine-readable error bodies are a gap (G-CLI-3), not invented here.
5. The shapes below are versioned by this document; changing them is a contract change
   and needs the CLI parity corpus (T4.6) updated in the same PR.

## 3. `worca run` — start a run and watch it

### 3.1 Usage

```
worca run (--prompt "<task>" | --file <path|->) [--mock] [--engine <id>]
          [--guardrails <mode>] [--json] [--yes|--non-interactive] [--api-url <url>]
```

| flag | meaning | M1 |
|---|---|---|
| `--prompt <text>` | the task; required unless `--file` | yes |
| `--file <path\|->` | read the task from a file (or stdin with `-`); exactly one of `--prompt`/`--file` | yes |
| `--mock` | select the deterministic mock engine by sending `mock: true`. Frozen D5: T5.1's executor honours it; until that round-trip is real the API answers the typed `422`, and the CLI prints the envelope's message and exits `1` (a server capability rejection, not a usage error) | yes (T5.1 + T3.2, D5) |
| `--engine <id>` | engine id: `mock` (alias of `--mock`, sets `mock: true`) or `omp` (real engine, omits `mock`). Anything else exits `2` with "engine <id> is not recognised (use 'mock' or 'omp')"; `--mock --engine ...` together exits `2` | yes |
| `--json` | final `RunDto` on stdout | yes |
| `--yes`, `--non-interactive` | accepted for parity; M1 has no interactive questions, and a parked run under this flag exits `3` | yes |
| `--workflow <path\|name>` | pick a workflow template | gap G-CLI-4 (T3.4) |
| `--guardrails <mode>` | `permissive\|normal\|strict`, maps to `CreateRunInput.guardrails`; invalid value → exit 2 (T5.3) | yes |
| `--project <dir>` | run inside a project | gap G-CLI-6 (T3.3) |
| `--title <t>` | run title (not in `CreateRunInput`/`RunDto`) | gap G-CLI-7 (T3.2 contract) |
| `--api-url <url>` | the server to talk to (global, §2.3; overrides `WORCA_API_URL`) | yes |
| `--no-wait` | print the id and return immediately | not M1 (foreground only; see D-CLI-3) |

`--prompt` with an empty/whitespace-only value is a usage error (`2`): the contract's
`NonEmptyString` after trimming is checked client-side before any request. The same
non-empty-after-trim check applies to the text read from `--file` or stdin (an empty
file/stdin is a usage error, `2`); the `prompt` sent is the entered text **unchanged** —
the CLI does not silently trim user content.

### 3.2 Behaviour

1. Validate flags (one prompt source, no unknown flags) — exit `2` on failure.
2. `POST /api/runs` with `{ prompt }` (plus `mock: true` when `--mock` **or**
   `--engine mock` was given; the server's typed `422` for an unsupported mock is a hard
   error — exit `1`, no retry).
3. Print the created run: human mode `Run <full id> created` — the CLI always prints the
   full id so every later command (`show`, `stop`) accepts what was printed (no short-id
   shorthand exists in the CLI). `--json` prints nothing yet.
4. Poll `GET /api/runs/:id` at 1 s; human mode prints a line on every status change
   (`Waiting → Working → Done`); `--json` prints only the final document.
   Ctrl-C performs the cancel handshake (§3.4).
5. Settle and exit per §3.3.

Polling cadence is deliberately per surface: the CLI prints status transitions and uses
**1 s**; the web list/detail uses 3 s (`runs-experience.md` D3). They are not required to
share one constant — the surfaces have different feedback needs.

Network failure during creation is ambiguous (the request may have been applied):
the CLI prints `worca: request outcome unknown for run creation; check: worca runs list`
and exits `1`; it must **not** retry automatically (no idempotency key exists yet —
G-CLI-8). List/detail reads are safe to retry once.

### 3.3 Human output and exit

Human success looks like:

```
Run 3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11 created
  Waiting → Working → Done
  done in 4.2s
  next: worca runs show 3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11
```

Failure prints the final status and a one-line reason from the envelope (when the API
supplied one) to stderr, e.g.
`worca: run 3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11 failed (500 INTERNAL) — see: worca runs show 3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11`.

| outcome | exit | stdout |
|---|---|---|
| final `done` | `0` | human summary / `RunDto` |
| final `failed` | `1` | human summary / `RunDto` (the DTO is data, the failure is the code) |
| final `cancelled` | `1` | human summary / `RunDto` |
| parked (`needs-you`/`paused`/`interrupted`) in non-interactive mode (`--yes`/`--non-interactive` or no TTY) | `3` | summary naming the parked status and resume hint (future) / `RunDto` |
| parked interactively (TTY and no `--yes`) | `0` | summary (legacy parity: a pause the person witnessed is not an error) / `RunDto` |
| cancel delivered, run still non-terminal after 10 s | `1` | stderr message; **nothing** on stdout, no DTO |
| API/network error | `1` | human lines already printed stay; no final summary / **nothing** on stdout in `--json` |
| usage | `2` | **nothing** |
| interrupt `130`/`143` | `130`/`143` | stderr message; **nothing** on stdout |

`--json` on a settled run prints the final `RunDto` exactly as `GET /api/runs/:id` returns
it (optional bookends omitted). A `failed`/`cancelled` run still prints its `RunDto` on
stdout in `--json` mode — the exit code carries the failure, the DTO carries the data.

### 3.4 Ctrl-C / SIGTERM (M1 divergence, deliberate)

- First Ctrl-C: `POST /api/runs/:id/cancel`, print `Cancelling run…`, wait up to 10 s for a
  terminal status; then exit `1` (the run is `cancelled`).
- If a second Ctrl-C arrives while cancelling: exit `130` immediately; the cancel request
  may still land server-side (report it as "cancel requested, outcome unknown").
- The two `409 CONFLICT` bodies are distinguished by their pinned messages: the
  illegal-transition one is `run '<id>' cannot cancel from status '<status>'`
  (terminal — report it), while the retryable lost compare-and-set one is
  exactly `run '<id>' changed while the request was applied — retry`
  (re-read with `worca runs show <id>` and use its settle/status rule). Both
  are documented in `docs/api/RUNS.md`; the exact stale wording is asserted by
  the server test, so the CLI can match on it safely.
- If the cancel request itself fails (network/server error): print
  `worca: cancel could not be delivered — the run may still be live` and exit `130`
  (the person interrupted; the outcome is unknown, and a retry is `worca runs show` plus the
  web cancel action).
- If the run reaches a **terminal status on its own during the wait** — `done` or
  `failed` before the cancel lands — report that status and use the settle rule from §3.3
  (`done` → `0`, `failed` → `1`); a later cancel does nothing (terminal immutability), and
  the CLI must not relabel the run as cancelled.
- If the cancel was delivered but the run is **still not terminal after the 10 s wait**
  (a slow engine ignoring pause), print
  `worca: cancel delivered, but the run is still <status> after 10 s — check: worca runs show <id>`
  and exit `1` (the command cannot report a terminal outcome; the exit does not claim the
  run is cancelled).
- **Interrupt while `POST /api/runs` is still in flight** (the id has not been printed yet):
  there is no run id to cancel and none to print, so print
  `worca: interrupted before the run was created; the outcome is unknown — check: worca runs list`
  and exit `130` (SIGINT) / `143` (SIGTERM). After the id line exists, the message and the
  handshake are the cancel ones (`worca runs show <id>`). Never retry automatically. Once the
  `Run <full id> created` line has been printed, every interrupt takes the cancel
  handshake above (the id is known; do not claim the run may not exist).
- SIGTERM: same cancel attempt, exit `143`.
- **Divergence from legacy** (`1st Ctrl-C = pause, 2nd = stop`): M1 has no pause endpoint.
  Recorded for the parity corpus (T4.6) and revisited with G5/G-CLI-9.

### 3.5 Acceptance criteria

- [ ] **AC-RUN-1** Given a prompt, when `worca run --prompt "..."` runs against a green
  API, then exactly one `POST /api/runs` is made with `{prompt}` (body captured in the
  test), the returned id is printed, and the process exits `0` after the run reports
  `done`.
- [ ] **AC-RUN-2** Given `--json`, when the run settles, then stdout is one JSON document
  that decodes as `RunDto` with the same id and terminal status as the API; stderr is
  empty on success.
- [ ] **AC-RUN-3** Given a run that ends `failed`, then exit is `1`; with `--json` the
  `RunDto` is still valid on stdout.
- [ ] **AC-RUN-4** Given no server, then stderr names the URL, stdout is empty, exit `1`,
  and no run was created.
- [ ] **AC-RUN-5** Given `--prompt ""`, an empty/whitespace-only `--file`/stdin, `--prompt`
  plus `--file`, an unknown flag, or `--engine claude`, then exit `2` with one `worca: …`
  line and no HTTP request (asserted with a stub client).
- [ ] **AC-RUN-9** Given `--mock` and an API that answers the typed `422` (mock not
  available yet), then one create request is made with `mock: true`, the message names the
  gap, exit is `1` (not `2`), and no run exists afterwards.
- [ ] **AC-RUN-6** Given network failure on create, then the message says the outcome is
  unknown and no retry is attempted (request count stays 1), exit `1`.
- [ ] **AC-RUN-7** Given Ctrl-C during a live run, then one cancel request is issued, the
  final status is reported, and exit is `1` when the status is `cancelled`; a run that
  reaches `done`/`failed` on its own during the wait reports that status with the §3.3 exit
  (`0`/`1`) and is not relabelled; a second Ctrl-C, or a cancel request that cannot be
  delivered, exits `130` with the "outcome unknown" message; a delivered cancel whose run is
  still non-terminal after 10 s prints the "still <status> after 10 s" line and exits `1`
  without claiming cancellation.
- [ ] **AC-RUN-8** A run that parks in non-interactive mode (`--yes`/`--non-interactive`,
  **or no TTY**) exits `3` and prints the parked status; a park on an interactive TTY
  without `--yes` exits `0` (M1 verification: a stubbed API returns
  `needs-you`/`paused`/`interrupted`; no M1 executor produces this state — the branch is
  contract coverage for later engines); with `--json` the parked `RunDto` is on stdout.
- [ ] **AC-RUN-12** Given the slow-cancel branch (run still non-terminal after 10 s) or an
  interrupt exit `130`/`143`, stdout is empty in `--json` mode (no `RunDto` is claimed) and
  the message is on stderr.
- [ ] **AC-RUN-10** Given Ctrl-C while the create request is still in flight (before the
  id is printed), then the "interrupted before the run was created; the outcome is unknown"
  line is printed, no cancel request is attempted (no id), and the exit is `130`; an
  interrupt after the id line takes the cancel handshake, not this branch.
- [ ] **AC-RUN-11** `--engine mock` produces exactly the same create body as `--mock`
  (`mock: true`) — asserted on the captured request; any other `--engine` value exits `2`
  with no request.

## 4. `worca runs list` — see runs

### 4.1 Usage

```
worca runs list [--status <status>] [--json] [--api-url <url>]
```

| flag | meaning | M1 |
|---|---|---|
| `--status <s>` | exact status filter, case-insensitive; one of the nine `RUN_STATUSES` | yes (client-side; server query is T3.8) |
| `--json` | `RunDto[]` exactly as `GET /api/runs` returns | yes |
| `--api-url <url>` | the server to talk to (global, §2.3) | yes |
| `--project <name>`, `--tag <tag>` | legacy filters | gaps G-CLI-6 (project: T3.3/T3.8) and G-CLI-10 (tags: candidate T3.11) — parse and reject with exit `2` naming the gap |

Bare `worca runs` lists (legacy parity). `worca runs list --help` and `worca runs help`
print usage and exit `0`.

### 4.2 Human output

Fixed columns, ordered newest-first by `createdAt` (the API's order; the CLI may not
re-sort):
`ID` (**full id**, the exact value `show` accepts — never truncated in human mode),
`STATUS` (status word, padded), `CREATED` (relative "3m ago"), `PROMPT` (first line,
max 60 chars, ellipsis). Columns are sized from the data;
colour is applied after padding so alignment is stable without colour.

- Empty and no filters: `No runs yet. Start one with: worca run --prompt "<task>"` — exit
  `0`.
- Empty with a filter: `No runs match --status <s>.` — exit `0` (legacy parity: empty is
  not an error).
- The gap between `createdAt` order and "what I care about" (live first) is deliberately
  not invented: no client-side regrouping in M1.

### 4.3 `--json` output

Without `--status`: the array from `GET /api/runs`, passed through unchanged as one JSON
document — `[{"id","prompt","status","createdAt","updatedAt",...}, ...]`, newest-first,
optional bookends omitted. Empty → `[]`, exit `0`.

With `--status <s>`: the same array **filtered client-side** by exact status, preserving
the API's order and element shape (a subset, never a re-sort or a re-shape). The
deep-equality guarantee of AC-LIST-2 applies to the unfiltered case; the filtered case is
covered by AC-LIST-3 and AC-LIST-8.

### 4.4 Acceptance criteria

- [ ] **AC-LIST-1** Given three runs, when the list is printed, then the order equals
  `GET /api/runs` order (asserted by comparing ids, not by re-sorting in the test).
- [ ] **AC-LIST-2** Given `--json`, then stdout parses as an array of `RunDto` and every
  element equals the API response element-by-element (deep equality).
- [ ] **AC-LIST-3** Given a valid `--status working`, only `working` runs are printed;
  status matching is case-insensitive; exit `0` even when the result is empty.
- [ ] **AC-LIST-4** Given an invalid `--status`, exit `2` and a message listing the nine
  valid statuses; no request is made.
- [ ] **AC-LIST-5** Given `--project` **or** `--tag`, exit `2` and a message naming the
  missing ticket (no silent ignore).
- [ ] **AC-LIST-6** Given a server error, stdout is empty (in `--json`), stderr has one
  line, exit `1`.
- [ ] **AC-LIST-7** The human `ID` column is the full id: passing the printed value to
  `worca runs show` returns the same run (the triage journey in §7 must work as written).
- [ ] **AC-LIST-8** Given `--status <s> --json`, stdout is exactly the API array filtered
  to that status, in the API's order, with elements unchanged; empty result → `[]`, exit
  `0`; the same run set as the human-mode filter.

## 5. `worca runs show <id>` — inspect one run

### 5.1 Usage

```
worca runs show <id> [--json] [--api-url <url>]
worca runs <id>          # legacy alias, same behaviour
```

M1 accepts the **full id** returned by `list`/`run`. Unique-prefix resolution is a legacy
convenience that needs a list scan or a server prefix endpoint; it is a gap (G-CLI-11),
not implemented.

### 5.2 Human output

```
<first line of prompt>
  id       3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11
  status   Working
  created  2026-11-08 11:57:21 (2m ago)
  started  2026-11-08 11:57:23 (2m ago)
  updated  2026-11-08 11:57:40 (just now)
  prompt   <full prompt, wrapped, indented>
```

All lines come from `RunDto` (`createdAt`, `startedAt?`, `finishedAt?`, `updatedAt`); only
fields present are printed and absent bookends are omitted. No
`project`, `engine`, `cost`, `branch`, `result`, `title` lines in M1 (they are not in the
contract): printing `—` for them would imply data the product does not have.

### 5.3 `--json`

The `RunDto` from `GET /api/runs/:id`, unchanged.

### 5.4 Errors and acceptance criteria

- `404` → stderr `worca: no run with id "<id>"`, stdout empty, exit `1`.
  (Legacy used the usage exit `2` for an unknown id via its `fail()` path; this spec
  treats an unknown id as a data miss — recorded as parity divergence for T4.6, see
  D-CLI-1.)
- API/network error → exit `1`, one stderr line.
- Missing id or more than one id → exit `2`.

- [ ] **AC-SHOW-1** Given an existing id, human output contains id, status word and every
  present timestamp; no field appears that is absent from the DTO.
- [ ] **AC-SHOW-2** Given `--json`, stdout deep-equals `GET /api/runs/:id`.
- [ ] **AC-SHOW-3** Given an unknown id, exit `1`, stderr names the id, stdout is empty.
- [ ] **AC-SHOW-4** Given no id or two ids, exit `2` with usage text.
- [ ] **AC-SHOW-5** The legacy alias `worca runs <id>` behaves identically (one test
  asserts the same output for both spellings).

## 6. `worca graph validate` — check a workflow before running

New command (not in the legacy 28): the legacy only validated a graph implicitly at run
start. It validates with the same pure domain validator the server will use
(`validateGraph`, V1–V31), so the result is identical wherever it is checked (T3.4).

### 6.1 Usage

```
worca graph validate <workflow.json|-> [--agents <dir>] [--scripts <dir>]
                      [--allow-unplaceable] [--json]
```

| flag | meaning |
|---|---|
| `<workflow.json\|->` | a workflow v2 template (`GraphTemplateSchema`); `-` reads stdin |
| `--agents <dir>` | directory of agent cards/metadata used to resolve ports (V4/V14–V23) |
| `--scripts <dir>` | directory of script metadata used to resolve ports |
| `--json` | `ValidationResult` on stdout |
| `--allow-unplaceable` | passes the domain `allowUnplaceable` option (relaxes the V2/V3 placeability rules). It does **not** resolve ports: unresolved keyed-node ports still produce V4 errors (AC-VAL-4), so the command never reports `ok` for a graph it could not check |

No server is contacted in M1: the command reads the file, decodes the template with the
contract schema, resolves ports from the given metadata directories (agent/script
normalizers already exist), and runs the validator. Without `--agents`/`--scripts`, keyed
nodes have unresolved ports and produce V4 issues — the output says so; the command does
not silently pass a graph it could not check.

### 6.2 Output and exit

Human mode:

```
workflow.json: 2 errors, 1 warning
  error   V5   wire w_1 from n_a.out targets unknown port in n_b.in1
  error   V20  task node n_t is not wired
  warning V15  node n_z is unreachable
```

One issue per line: level (`error`/`warning`), code (`V1`…`V31`), message. Order follows
the validator's collection order (errors then warnings are already separate arrays; the
human block prints errors first, then warnings). A clean file prints `workflow.json: ok`
and nothing else.

`--json` prints the domain `ValidationResult` unchanged:

```json
{
  "ok": false,
  "errors": [{ "code": "V5", "message": "…", "wireId": "w_1" }],
  "warnings": [{ "code": "V15", "message": "…", "nodeId": "n_z" }]
}
```

`Issue` keys are `code`, `message` and optional `nodeId`/`wireId`/`wireIds`/`portId`/
`sessionId`/`incomplete` (`packages/domain/src/graph/types.ts`).

| outcome | exit |
|---|---|
| file decoded, no errors (warnings allowed) | `0` |
| file decoded, ≥1 error | `1` |
| file unreadable, invalid JSON, or not a v2 template (decode failure) | `2` |
| missing argument / unknown flag | `2` |

A decode failure must name the first contract violation (path + message) on stderr; it is
a usage error because the input is not a workflow at all.

### 6.3 Acceptance criteria

- [ ] **AC-VAL-1** Given the committed clean differential graph fixture, exit `0`, human
  output says `ok`, `--json` has `ok: true`, `errors: []`.
- [ ] **AC-VAL-2** Given a fixture that the validator rejects (e.g. two task nodes), exit
  `1`; `--json` equals `validateGraph(template)` deep-equal (same codes/messages).
- [ ] **AC-VAL-3** Given a malformed JSON file, exit `2`, stderr says the file is not
  valid JSON, no validator run.
- [ ] **AC-VAL-4** Given a graph with a keyed node and no `--agents`, the output includes
  the unresolved-ports issue (V4) — the command never reports `ok` for a graph whose ports
  it could not resolve. The same holds with `--allow-unplaceable` added: the flag relaxes
  placeability only, so V4 is still present and the exit is `1`.
- [ ] **AC-VAL-5** Given `--agents`/`--scripts` directories, the resolved ports match the
  metadata (same `portsFn` the server-side validate would use); one test pins the same
  fixture through domain `validateGraph` directly.
- [ ] **AC-VAL-6** Warnings alone never change the exit code from `0`; `--json` still
  lists them.
- [ ] **AC-VAL-7** The command performs no network I/O (test injects a failing HTTP client
  or asserts zero requests).

## 7. Scripted journeys (what the product promises)

**J1 — first run from the terminal.** `worca run --prompt "add a hello test"` → prints the
run id, waits, exits `0` with `done`; then `worca runs show <id> --json | jq .status`
returns `"done"`; the web UI lists the same run at the same id.

**J2 — CI gate.** A pipeline checks its workflow first, then starts a mock run:
`worca graph validate .worca/workflows/ci.json --json` (exit `0` clean, `1` errors) then
`worca run --prompt "$TASK" --mock --yes --json > run.json` (the `--mock` round-trip is
real once T5.1/T3.2 land; until then the server's typed `422` makes the job fail loudly
with exit `1` rather than pretend). The job **branches on the exit code first**, one arm
per code: `0` → `done` (parse `run.json`); `1` → a settled `failed`/`cancelled` run (its
`RunDto` is in `run.json`) **or** an API/network error (stdout empty by §2.4 rule 4 — check
the file first, then stderr); `2` → usage error, nothing was run and stdout is empty (fix
the command line; never parse `run.json`); `3` → parked (`RunDto` in `run.json`, retry
policy); `130`/`143` → interrupted (no document).

**J3 — failure triage.** `worca runs list --status failed` shows the failing runs newest
first; `worca runs show <id>` shows prompt, status and timestamps; the person re-runs the
same task with `worca run --prompt "<same prompt>"` (M1 has no automatic `retry` verb;
the web "Retry" button is the same `POST /api/runs`).

## 8. Gaps and decisions

| id | gap / decision | consequence | owner |
|---|---|---|---|
| G-CLI-1 | CLI is API-only; legacy reads worked with no server | needs a running server; auto-start/spawn deferred | **candidate T4.8** (server lifecycle) — D-CLI-2; to be inserted in the follow-up docs PR |
| G-CLI-2 | no CLI command to start/stop the server | documented manual start for M1 | **candidate T4.8** (server lifecycle) — to be inserted in the follow-up docs PR |
| G-CLI-3 | no machine-readable error body for CLI failures | scripts branch on exit codes + stderr; add a JSON error shape later (needs a decision) | T4.5 |
| G-CLI-4 | `--workflow` needs workflow CRUD/validate | exit `2` with a named-ticket message in M1 | T3.4 |
| G-CLI-5 | `--guardrails` needs the compiler | **implemented (T5.3)**: flag maps to `CreateRunInput.guardrails`; no server field defaults apply | T5.3 |
| G-CLI-6 | `--project` needs projects endpoints/fields | exit `2`; list has no project column | T3.3 |
| G-CLI-7 | `--title` is not in `CreateRunInput`/`RunDto` | not accepted in M1 | T3.2 contract |
| G-CLI-8 | no idempotency key on `POST /api/runs` | create is at-most-once in the CLI, ambiguous failure is reported, not retried | T3.2 |
| G-CLI-9 | no pause/resume/answer verbs | Ctrl-C cancels; legacy pause behaviour returns with G5 | T4.2 + control endpoints |
| G-CLI-10 | `--tag` needs run tags/labels | exit `2`; not in M1 | **candidate T3.11** (run tags/labels) — to be evaluated in the follow-up docs PR |
| G-CLI-11 | unique-prefix id resolution | full id only in M1 | T4.2 |
| G-CLI-12 | agent/script metadata directory layout for `graph validate` | flags `--agents`/`--scripts`; default layout is a product decision | **candidate T4.7** (one of the seven proposals) — to be inserted in the follow-up docs PR |
| G-CLI-13 | no `worca stop` **verb** in M1 | M1 cancel = the web action (`/runs/:id`) plus the `worca run` Ctrl-C handshake (§3.4); **`runs pause`/`runs resume` are implemented (T3.10a)**; the `stop` verb stays post-M1 | T3.10a/T4.2 |

G-CLI-1 and G-CLI-2 (server lifecycle) have **no dedicated ticket on `main` today**: they
are owned by **candidate T4.8** (`worca server` discovery/status/start hint, outside M1),
to be evaluated in the same follow-up docs PR that inserts the seven M1 proposals. Until
then D-CLI-2 (manual start, actionable failure) is the accepted M1 behaviour.

**Frozen decisions (Lead, 2026-11-08):**

- **D-CLI-1** Unknown run id in `show` → **exit `1`** (data miss); usage/flag errors → `2`.
  Both are documented above; the legacy `fail()`-based `2` is a recorded divergence for
  T4.6.
- **D-CLI-2** No server auto-start in M1. The CLI reads `--api-url` / `WORCA_API_URL` and
  fails with exit `1` plus an actionable message when the server is unreachable.
- **D-CLI-3** Foreground-only `worca run` in M1; `--detach`/`--no-wait` comes with the
  event stream (T3.5/T4.3).
- **D-CLI-4** The JSON shapes above are the M1 contract; any change updates this doc and
  T4.6's corpus in the same PR.

## 9. Traceability

| acceptance | contract / shape | endpoint / command | ticket |
|---|---|---|---|
| AC-RUN-1, AC-RUN-2 | `CreateRunInput`, `RunDto` | `POST /api/runs`, `GET /api/runs/:id` | T4.3, T3.2 |
| AC-RUN-3, AC-RUN-9, AC-RUN-11 | `RunDto`, `ApiErrorEnvelope` (incl. typed `422`, D5) | same | T4.3, T3.2, T5.1 |
| AC-RUN-4…AC-RUN-8, AC-RUN-10, AC-RUN-12, AC-ENV-1 | usage/exit-code table; `WORCA_API_URL`/`--api-url` | client-side; `POST /api/runs`, `POST /api/runs/:id/cancel` (T3.2) | T4.3, T4.1 |
| AC-LIST-1…AC-LIST-8 | `RunDto[]` (newest-first, `created_at DESC, id DESC`) | `GET /api/runs` | T4.2, T3.2 |
| AC-SHOW-1…AC-SHOW-5 | `RunDto`, `404` envelope | `GET /api/runs/:id` | T4.2, T3.2 |
| AC-VAL-1…AC-VAL-7 | `GraphTemplate`, `ValidationResult`, `Issue` | `validateGraph` (in-process; no endpoint) | T4.7 |

Every AC in this file is therefore backed by a contract shape and an owning ticket, which
is what `docs/product/definition-of-done.md` DoD-1 asks for.
