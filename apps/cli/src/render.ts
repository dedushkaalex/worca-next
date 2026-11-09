import type { RunDto, RunStatus } from "@worca-next/contracts"
import { DateTime } from "effect"

/** Terminal states: the run will not change again (frozen lifecycle). */
const TERMINAL: ReadonlySet<string> = new Set(["done", "failed", "cancelled"])
/** Parked states: waiting for a person; nobody is attached in non-interactive mode. */
const PARKED: ReadonlySet<string> = new Set(["needs-you", "paused", "interrupted"])

export const isTerminalStatus = (status: RunStatus): boolean => TERMINAL.has(status)

export const isParkedStatus = (status: RunStatus): boolean => PARKED.has(status)

/** A run the watch stops on: terminal, or parked (a parked run is a settled
 *  outcome for the frozen exit table — exit 0 on a TTY, 3 in non-interactive). */
export const isSettledStatus = (status: RunStatus): boolean =>
  isTerminalStatus(status) || isParkedStatus(status)

/** Human status word: `Waiting`, `Working`, `Needs-you` (same word, capitalised). */
export const statusWord = (status: RunStatus): string =>
  `${status.charAt(0).toUpperCase()}${status.slice(1)}`

/** The full id always prints; the table shows the legacy 8-char prefix. */
export const shortId = (id: string): string => id.slice(0, 8)

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

/** `just now`, `3m ago`, `2h ago`, `4d ago` — the list's updated column. */
export const relativeTime = (at: DateTime.Utc, now: DateTime.Utc): string => {
  const millis = DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at)

  if (millis < MINUTE) {
    return "just now"
  }

  if (millis < HOUR) {
    return `${Math.floor(millis / MINUTE)}m ago`
  }

  if (millis < DAY) {
    return `${Math.floor(millis / HOUR)}h ago`
  }

  return `${Math.floor(millis / DAY)}d ago`
}

const seconds = (millis: number): string => `${(millis / 1000).toFixed(1)}s`

/** `done in 4.2s` style duration: whole minutes when long, one-decimal seconds. */
export const humanDuration = (millis: number): string =>
  millis < MINUTE ? seconds(millis) : `${Math.floor(millis / MINUTE)}m ${seconds(millis % MINUTE)}`

/** Wall-clock duration of the run: created→finished, else created→updated. */
export const runDurationMillis = (run: RunDto): number =>
  DateTime.toEpochMillis(run.finishedAt ?? run.updatedAt) - DateTime.toEpochMillis(run.createdAt)

/** The first line of a potentially multi-line value (prompts and error text). */
export const firstLine = (value: string): string => value.split("\n")[0] ?? value

/** One-terminal-cell-safe prompt cell: first line, bounded, ellipsised. */
export const promptCell = (prompt: string, width = 60): string => {
  const line = firstLine(prompt)

  return line.length <= width ? line : `${line.slice(0, width - 1)}…`
}

/** The human list prints the FULL id (frozen AC-LIST-7: the value a person copies
 *  must be accepted by `worca runs show`). */
const COLUMNS = { id: 36, status: 10, created: 10 } as const

const pad = (value: string, width: number): string => value.padEnd(width)

/** Human `runs list` table: ID / STATUS / CREATED / PROMPT. */
export const renderRunsTable = (runs: ReadonlyArray<RunDto>, now: DateTime.Utc): string => {
  const header = `${pad("ID", COLUMNS.id)}  ${pad("STATUS", COLUMNS.status)}  ${pad("CREATED", COLUMNS.created)}  PROMPT`

  const rows = runs.map(
    (run) =>
      `${pad(run.id, COLUMNS.id)}  ${pad(statusWord(run.status), COLUMNS.status)}  ${pad(
        relativeTime(run.createdAt, now),
        COLUMNS.created,
      )}  ${promptCell(run.prompt)}`,
  )

  return [header, ...rows].join("\n")
}

const stamp = (at: DateTime.Utc): string => DateTime.formatIso(at).replace("T", " ").slice(0, 19)

const line = (label: string, value: string): string => `  ${label.padEnd(8)} ${value}`

/** Human `runs show`: prompt first line, then only DTO fields (absent bookends
 *  omitted), with the legacy relative-time hints (`docs/product/cli-journey.md` §5.2). */
export const renderRunDetail = (run: RunDto, now: DateTime.Utc): string => {
  const withRelative = (at: DateTime.Utc): string => `${stamp(at)} (${relativeTime(at, now)})`

  const bookends = [
    line("created", withRelative(run.createdAt)),
    ...(run.startedAt === undefined ? [] : [line("started", withRelative(run.startedAt))]),
    ...(run.finishedAt === undefined ? [] : [line("finished", withRelative(run.finishedAt))]),
    line("updated", withRelative(run.updatedAt)),
  ]

  return [
    firstLine(run.prompt),
    line("id", run.id),
    line("status", statusWord(run.status)),
    ...bookends,
    line("prompt", run.prompt),
  ].join("\n")
}
