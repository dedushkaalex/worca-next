# CLI — getting started (`worca`)

The `worca` binary is a **client of the HTTP API**: every read/control path goes
through the same endpoints the web client uses. The frozen product contract is
`docs/product/cli-journey.md` (§2 global CLI contract, §2.2 exit codes, §2.3
server discovery, §2.4 `--json`); T4.1 implemented the M1 skeleton
`version` / `help` / `health` / `identity` and T4.2 added the frozen journey
surface `run`, `runs list/show/cancel` and `graph validate`.

The CLI lives in `apps/cli` (`@worca-next/cli`). It ships as TypeScript sources
executed with Node's type stripping (no bundle artifact yet, like `apps/server`):

```sh
pnpm cli --version         # run from the checkout (dev path; no install needed)
pnpm cli health --json
# after `pnpm install` the workspace bin is linked, and the installed entry point
# (bin/worca.mjs → node --experimental-strip-types src/main.ts) also works:
pnpm exec worca health
```

`pnpm build:cli` runs the package build target, which is the repository typecheck
(`effect-tsgo tsc -p tsconfig.json`): the skeleton has no separate bundle yet, and
root `pnpm build` includes the CLI through its `build` script. Importing the
package's library entry (`src/index.ts`) never starts the runtime; only
`bin/worca.mjs` / `src/main.ts` do.

## Commands (M1)

| command | behaviour | exit |
|---|---|---|
| `worca --version` / `worca version` | prints `worca <version>` (same renderer for both; version read lazily from `apps/cli/package.json`); `--json` prints `{"name":"worca","version":"…"}` | 0 |
| `worca --help` / `worca help` / `worca <cmd> --help` | generated help on stdout | 0 |
| `worca health` | `GET /api/health`; human line `ok <service> at <url>`; `--json` prints the `Health` DTO unchanged | 0 / 1 / 2 |
| `worca identity` | `GET /api/identity`; human line `<service> <version> (instance <id>)`; DTO unchanged in `--json` | 0 / 1 / 2 |
| `worca runs` / `worca runs list [--status <s>] [--limit <n>] [--json]` | `GET /api/runs`; human newest-first table (full id, status, created, prompt); `--status` is a case-insensitive client-side exact filter, `--limit` a client-side cap (M1 server list is unpaginated); empty (no filter) → `No runs yet. Start one with: worca run --prompt "<task>"`, empty filtered → `No runs match --status <s>.`; invalid `--status`/`--limit` → 2 | 0 / 1 / 2 |
| `worca runs events <id> [--after <seq>] [--limit <1..200>] [--json]` | `GET /api/runs/:id/events`; human `#<sequence> <type> <eventId>` lines (ascending), `--json` the `RunEventDto[]`; 404 → exit 1 | 0 / 1 / 2 |
| `worca runs show <id> [--json]` | `GET /api/runs/:id`; human detail (prompt, id, status, present timestamps); 404 → `worca: no run with id "<id>"` | 0 / 1 / 2 |
| `worca runs pause <id> [--json]` / `worca runs resume <id> [--json]` | `POST /api/runs/:id/pause|resume`; prints the updated `RunDto` (`paused` / `waiting`); 404 → exit 1, 409 (illegal transition, D-M2-4) → exit 1 with the envelope message | 0 / 1 / 2 |
| `worca runs cancel <id> [--json]` | `POST /api/runs/:id/cancel`; prints the cancelled `RunDto`; 404 → exit 1, 409 → exit 1 with the envelope message (a terminal run is never reported as cancelled) | 0 / 1 / 2 |
| `worca run (--prompt <text> \| --file <path\|->) [--mock] [--engine mock\|omp] [--json] [--yes\|--non-interactive]` | `POST /api/runs` (`mock: true` for `--mock`/`--engine mock`; `--engine omp`/omitted runs the real OMP engine; unknown ids are 2), prints `Run <id> created`, polls `GET /api/runs/:id` at 1 s with a bounded wait, prints status transitions + the final outcome; Ctrl-C performs the cancel handshake (`POST /cancel`, 10 s settle window) | 0 / 1 / 2 / 3 / 130 / 143 |
| `worca graph validate <workflow.json\|-> [--agents <dir>] [--scripts <dir>] [--allow-unplaceable] [--json]` | local `validateGraph` (V1–V31): decode the v2 template, resolve ports from the optional `*.meta.json` directories, print `file: ok` or `file: N errors, M warnings` with one line per issue; no server contacted | 0 (clean) / 1 (validator errors) / 2 (unreadable/invalid JSON/not a v2 template) |
| `worca logs` / `stop` / `pause` / `resume` / `schedule` / `plugin` / `marketplace` / `models` / `workflow` / `script` | **not implemented yet** — exit 2 with a message naming the missing ticket or later milestone (`logs`/`schedule` name T4.3/T4.4; the other verbs say "a later T4.2 round" or "a later epic"), never a silent no-op | 2 |
| anything else | usage error (missing command, unknown flag/command) | 2 |

## Server discovery (`--api-url`, D-CLI-2 frozen)

Resolution order: `--api-url <url>` → `WORCA_API_URL` → `http://127.0.0.1:4317`
(the server's default `PORT`). M1 never auto-starts a server. Both `--api-url URL`
and `--api-url=URL` are accepted; trailing slashes are normalized.

- An invalid explicit URL — `--api-url` **or a non-empty `WORCA_API_URL`** — is a
  **usage error (exit 2) before any request**. The base must be an absolute
  `http(s)` URL **without credentials, query or fragment** (all three are rejected, and credentials, query and fragment are all
  redacted before any value is echoed in an error message):
  the message names the offending source, e.g.
  `worca: --api-url must be an absolute http(s) URL without credentials, query or fragment, got "…"`
  (or the same line with `WORCA_API_URL` when the env value is at fault).
- A missing/unreachable/timed-out server is a hard error (exit 1) with the frozen
  message: `worca: no Worca server at <url> (start it first, or set WORCA_API_URL, or pass --api-url)`.
  Requests are bounded (5 s), so a hung server cannot hang the CLI.

## Streams and errors

- **stdout** carries data only: help text, the human result line, or the one JSON
  document in `--json` mode.
- **stderr** carries diagnostics: `worca: <message>` (`Unrecognized flag: …`,
  unreachable/timed-out server, invalid URL, missing command, stub command),
  followed by `see: worca help` for usage errors. Parse errors do **not** print
  the full help document to stdout.
- `--json` never prints errors to stdout; exit codes are unchanged by `--json`.

## `--json` mode

`--json` is a global flag (accepted before or after the subcommand). It prints
**exactly one JSON document** on stdout (one trailing newline) and nothing else.
Keys are the contract DTO keys — no renaming, no `meta`/`ok` wrapper added to DTO
payloads (frozen rule §2.4):

| command | JSON shape |
|---|---|
| `worca version --json` / `worca --version --json` | `{"name":"worca","version":"<version>"}` (documented exception: there is no version DTO) |
| `worca health --json` | the `Health` DTO unchanged: `{"ok":true,"service":"worca-next"}` |
| `worca identity --json` | the `InstanceIdentity` DTO unchanged: `{"instanceId":"…","service":"worca-next","version":"0.0.0"}` |
| `worca runs list --json` | the `RunDto[]` from `GET /api/runs` (filtered/sliced when `--status`/`--limit` are given), unchanged elements |
| `worca runs show <id> --json` / `worca runs cancel <id> --json` / `worca runs pause|resume <id> --json` | the `RunDto` |
| `worca runs events <id> --json` | the `RunEventDto[]` (ascending `sequence`) |
| `worca run --json` | the final `RunDto` (failed/cancelled still print it — the exit code carries the outcome; an interrupt or the 10 s stuck-cancel prints nothing) |
| `worca graph validate --json` | the domain `ValidationResult` (`{ok, errors, warnings}`) unchanged |

## Exit codes (frozen table §2.2)

| code | meaning | M1 status |
|---|---|---|
| 0 | success (`version`, `help`, a successful read, `run` reached `done`, `graph validate` found no errors) | implemented |
| 1 | runtime failure / unreachable or timed-out server / non-2xx / contract mismatch / `run` failed or cancelled / validator errors | implemented |
| 2 | usage error (unknown flag, invalid `--api-url` **or `WORCA_API_URL`**, no command, invalid `--status`/`--limit`, unreadable/invalid workflow file, unimplemented command) | implemented |
| 3 | parked run in non-interactive mode (`--yes`/`--non-interactive` or no TTY) | implemented by `worca run`; a park watched on a TTY exits 0 |
| 130 | SIGINT (Ctrl-C) | the Node runtime maps SIGINT to an interrupt → 130; the `worca run` interrupt handshake may settle on 1 when the cancel lands (see `docs/product/cli-journey.md` §3.4) |
| 143 | SIGTERM (supervisor stop) | the CLI installs its own SIGTERM handler that exits 143 (the runtime would otherwise map it to 130, contradicting the frozen table); the `bin/worca.mjs` launcher forwards SIGTERM/SIGINT to the TypeScript child, so this also holds for the installed bin (covered by a child-process test) |

### Examples

```sh
worca runs list --status working --limit 5
worca runs show <full-id> --json
worca run --prompt "Add /search" --mock          # creates + polls to done
worca run --file - --mock < task.md              # task from stdin
worca graph validate workflow.json --agents agents --scripts scripts
worca graph validate - < workflow.json --json    # stdin, machine-readable result
```

`worca graph validate` ships rep fixtures under `apps/cli/fixtures/graph/`
(`valid`, `v5`, `v12`, `malformed`) and never contacts a server.

`effect/cli` owns parse-time reporting: the CLI installs a presenter that sends
help documents to stdout and concise parse/validation errors to stderr, mapped to
2; built-in `--help` is 0. `--wizard`/`--completions`/`--log-level` are disabled
(not part of the CLI contract yet). No command calls `process.exit` — the
classified code travels through `Runtime.errorExitCode` into the runtime teardown
(the SIGTERM handler in `src/signals.ts` is the only signal-triggered
`process.exit`, and it lives at the entry point).

## Tests

```sh
pnpm test:cli        # the CLI suite (also part of root `pnpm test` and `pnpm verify`)
```

`apps/cli/src/__tests__/cli.test.ts` drives the **real command tree** through
`Command.runWith` with a **mocked `HttpClient`** (no network, no server): version
text/JSON consistency, help (root and per-command), JSON shapes and
single-document output, default/flag/env URL resolution and precedence,
trailing-slash normalization, empty `WORCA_API_URL`, malformed `WORCA_API_URL` → exit 2 before any request, `--flag=value`,
unreachable / timeout / invalid-URL-before-request / credential redaction /
unknown-flag / no-command / stub-command / non-2xx / contract failures, stdout
emptiness on JSON usage errors, and the frozen exit-code table.
`apps/cli/src/__tests__/commands.test.ts`, `commands-run.test.ts` and
`commands-graph.test.ts` drive the same mocked-client harness for the frozen
journey surface: the empty-list lines, the `graph validate` result
deep-equalling `validateGraph` (and making zero requests), and the `run`
settle/JSON/exit branches. `apps/cli/src/__tests__/run-watch.test.ts` pins the
cancel-handshake outcomes and the frozen §3.4 lines.
`apps/cli/src/__tests__/signals.test.ts` pins the SIGTERM → 143 wiring;
`apps/cli/src/__tests__/bin-signal.test.ts` spawns the real bin against a silent
local TCP server and asserts the wrapper forwards SIGTERM so the process exits 143.
