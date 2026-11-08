# CLI — getting started (`worca`)

The `worca` binary is a **client of the HTTP API**: every read/control path goes
through the same endpoints the web client uses. The frozen product contract is
`docs/product/cli-journey.md` (§2 global CLI contract, §2.2 exit codes, §2.3
server discovery, §2.4 `--json`); this ticket (T4.1) implements the M1 skeleton
`version` / `help` / `health` / `identity`.

The CLI lives in `apps/cli` (`@worca-next/cli`) and runs from TypeScript sources
via Node's type stripping, like `apps/server`:

```sh
pnpm cli --version         # load-and-run from the checkout
pnpm cli health --json
# or, after linking/installing the package:
worca health
```

`pnpm build:cli` runs the repository typecheck (`effect-tsgo tsc`): the skeleton
has no separate bundle artifact yet, so the "build" is the type gate for the
source-run binary.

## Commands (M1 skeleton)

| command | behaviour | exit |
|---|---|---|
| `worca --version` / `worca version` | prints `worca <version>` (version read from `apps/cli/package.json`) | 0 |
| `worca --help` / `worca help` | generated help (commands, flags) | 0 |
| `worca health` | `GET /api/health`; human line `ok <service> at <url>` | 0; 1 on failure; 2 on bad usage |
| `worca identity` | `GET /api/identity`; human line `<service> <version> (instance <id>)` | same |
| anything else | prints the usage error (existing map: missing command, unknown flag/command) | 2 |

`worca run`, `worca runs`, … are later tickets (T4.2/T4.3); they are not
silently accepted by this skeleton.

## Server discovery (`--api-url`, D-CLI-2 frozen)

Resolution order: `--api-url <url>` → `WORCA_API_URL` → `http://127.0.0.1:4317`
(the server's default `PORT`). M1 never auto-starts a server.

- An invalid explicit URL (not absolute `http`/`https`) is a **usage error
  (exit 2) before any request**:
  `worca: --api-url must be an absolute http(s) URL, got "…"` (or
  `WORCA_API_URL` for the env value).
- A missing/unreachable server is a hard error (exit 1) with the frozen message:
  `worca: no Worca server at <url> (start it first, or set WORCA_API_URL, or pass --api-url)`.

## `--json` mode

`--json` is a global flag (accepted before or after the subcommand). It prints
**exactly one JSON document** on stdout (one trailing newline) and nothing else;
diagnostics stay on stderr, and exit codes are unchanged.

| command | JSON shape |
|---|---|
| `worca version --json` | `{"name":"worca","version":"<version>"}` (the documented exception: there is no version DTO) |
| `worca health --json` | the `Health` DTO unchanged: `{"ok":true,"service":"worca-next"}` |
| `worca identity --json` | the `InstanceIdentity` DTO unchanged: `{"instanceId":"…","service":"worca-next","version":"0.0.0"}` |

Keys are the contract DTO keys — no renaming, no `meta`/`ok` wrapper added to DTO
payloads (frozen rule §2.4). Errors write nothing to stdout.

## Exit codes (frozen table §2.2)

| code | meaning | implemented by this skeleton |
|---|---|---|
| 0 | success (`version`, `help`, a successful read) | yes |
| 1 | runtime failure / unreachable or erroring server / contract mismatch | yes |
| 2 | usage error (unknown flag, invalid `--api-url`, no command) | yes |
| 3 | parked run — reserved for `worca run` (T4.3) | no command can produce it yet |
| 130 | SIGINT (Ctrl-C) | produced by the Node runtime's signal handling, not by CLI code |
| 143 | SIGTERM (supervisor stop) | same; the runtime owns signal exits |

`effect/cli` owns parse-time reporting: parse/validation failures are rendered
by its presenter (help + error on stderr) and mapped to 2; built-in
`--help`/`--version` are mapped to 0. Handler failures are printed once as
`worca: <message>` on stderr; no command calls `process.exit` — the entry point
carries the classified code through `Runtime.errorExitCode` for the runtime
teardown.

## Tests

`apps/cli/src/__tests__/cli.test.ts` drives the real command tree through
`Command.runWith` with a **mocked `HttpClient`** (no network, no server): version
and help text, JSON shapes and single-document output, default/flag/env URL
resolution and precedence, unreachable/usage/non-2xx/contract failures and the
exit-code table. Output is captured through a fresh `TestConsole` per case.
