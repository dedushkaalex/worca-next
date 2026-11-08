import {
  DEFAULT_ORDER,
  DEFAULT_TIMEOUT_MS,
  MAX_ATTRIBUTION_BY,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  MAX_EXTRA_FILES,
  SCRIPT_EXTRA_GLOB_RE,
  SCRIPT_EXTRA_KIND_RE,
  SCRIPT_KEY_RE,
  SCRIPT_RUNTIMES,
  type Port,
  type ScriptExitCodes,
  type ScriptExtraFile,
  type ScriptParam,
  type ScriptPlatformValue,
  type ScriptPortType,
  type ScriptRuntime,
  type ScriptVerdict,
} from "@worca-next/contracts"
import { trimmed } from "./script-meta-text.ts"
import { isObject } from "./types.ts"
import { readExitCodes, readParams, readPlatformValue } from "./script-meta-values.ts"

/** Script sidecar FACT readers: identity/attribution, runtime program, timeout,
 *  shell exit codes, extra files and the mock shape. Every problem is a verbatim
 *  sentence in the error callback; nothing throws. */

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value)

const RUNTIME_VALUES: readonly string[] = SCRIPT_RUNTIMES

const isScriptRuntime = (value: unknown): value is ScriptRuntime =>
  typeof value === "string" && RUNTIME_VALUES.includes(value)

const isPlainBasename = (value: string): boolean =>
  value.trim() !== "" && !/[\\/]/u.test(value) && !value.includes("..")

const isNonEmptyString = (value: string): boolean => value.trim() !== ""

const readAttribution = (raw: Record<string, unknown>, err: (message: string) => void): void => {
  for (const field of ["createdBy", "updatedBy"] as const) {
    const stamp = raw[field]

    if (stamp === undefined || stamp === null) {
      continue
    }

    if (typeof stamp !== "string" || stamp.trim().length > MAX_ATTRIBUTION_BY) {
      err(`${field} must be a string of at most ${MAX_ATTRIBUTION_BY} characters`)
    }
  }
}

export interface IdentityFacts {
  readonly key: string
  readonly order: number
}

/** Key, metaVersion, order and the W19 attribution stamps (baseline order). */
export const readIdentity = (
  raw: Record<string, unknown>,
  err: (message: string) => void,
): IdentityFacts => {
  const key = trimmed(raw.key)

  if (key === "") {
    err("key is required")
  } else if (!SCRIPT_KEY_RE.test(key)) {
    err(`key "${key}" is not a valid script key`)
  }

  if (raw.metaVersion !== 2) {
    err("sidecar requires metaVersion 2")
  }

  // Baseline `Number(raw.order)` coercion is intentional: "5" => 5, null => 0,
  // true => 1; only a non-finite COERCED value is `order must be a number`.
  const order = raw.order === undefined ? DEFAULT_ORDER : Number(raw.order)
  const finite = Number.isFinite(order)

  if (!finite) {
    err("order must be a number")
  }

  readAttribution(raw, err)

  return { key, order: finite ? order : DEFAULT_ORDER }
}

export interface RuntimeFacts {
  readonly runtime: ScriptRuntime | null
  readonly file: ScriptPlatformValue | null
  readonly command: ScriptPlatformValue | null
  readonly params: readonly ScriptParam[]
}

/** A runtime program file; node/python REQUIRE one (both load a program file). */
const readProgramFile = (
  raw: Record<string, unknown>,
  runtime: ScriptRuntime | null,
  err: (message: string) => void,
): ScriptPlatformValue | null => {
  const file = readPlatformValue({
    raw: raw.file,
    field: "file",
    err,
    check: isPlainBasename,
    what: "must be a plain basename",
  })

  if ((runtime === "node" || runtime === "python") && file === null) {
    err(`runtime "${runtime}" requires file: the program to run`)
  }

  return file
}

/** The shell command slot; only legal on the shell runtime. */
const readCommand = (
  raw: Record<string, unknown>,
  runtime: ScriptRuntime | null,
  err: (message: string) => void,
): ScriptPlatformValue | null => {
  const command = readPlatformValue({
    raw: raw.command,
    field: "command",
    err,
    check: isNonEmptyString,
    what: "must be a non-empty string",
  })

  if (runtime !== null && runtime !== "shell" && command !== null) {
    err("command is only legal on the shell runtime")
  }

  return command
}

interface ShellNeedsInput {
  readonly runtime: ScriptRuntime | null
  readonly file: ScriptPlatformValue | null
  readonly command: ScriptPlatformValue | null
  readonly params: readonly ScriptParam[]
}

/** A shell script needs a program: a file, a command, or a command-typed param. */
const shellNeedsProgram = (input: ShellNeedsInput): boolean =>
  input.runtime === "shell" &&
  input.file === null &&
  input.command === null &&
  !input.params.some((param) => param.type === "command")

/** Runtime, program file/command, params and the cross-field runtime rules. */
export const readRuntimeFacts = (
  raw: Record<string, unknown>,
  err: (message: string) => void,
): RuntimeFacts => {
  const runtime = isScriptRuntime(raw.runtime) ? raw.runtime : null

  if (runtime === null) {
    err(`runtime must be one of ${SCRIPT_RUNTIMES.join(", ")}`)
  }

  const file = readProgramFile(raw, runtime, err)
  const command = readCommand(raw, runtime, err)
  const params = readParams(raw.params, err)

  if (shellNeedsProgram({ runtime, file, command, params })) {
    err('runtime "shell" needs a command, a file, or a command-typed param')
  }

  return { runtime, file, command, params }
}

export interface LimitFacts {
  readonly timeoutMs: number
  readonly exitCodes: ScriptExitCodes | null
  readonly verdict: ScriptVerdict | null
}

const readTimeout = (raw: Record<string, unknown>, err: (message: string) => void): number => {
  const timeout = raw.timeoutMs

  if (timeout === undefined) {
    return DEFAULT_TIMEOUT_MS
  }

  if (!isInteger(timeout) || timeout < MIN_TIMEOUT_MS) {
    err(`timeoutMs must be an integer >= ${MIN_TIMEOUT_MS}`)

    return DEFAULT_TIMEOUT_MS
  }

  if (timeout > MAX_TIMEOUT_MS) {
    err(`timeoutMs must be at most ${MAX_TIMEOUT_MS} (24 h)`)

    return DEFAULT_TIMEOUT_MS
  }

  return timeout
}

/** The verdict slot: a plain-basename `filename` (baseline `readVerdict`). */
const readVerdict = (raw: unknown, err: (message: string) => void): ScriptVerdict | null => {
  if (raw === undefined) {
    return null
  }

  const filename = isObject(raw) ? trimmed(raw.filename) : ""

  if (filename === "") {
    err("verdict must be an object with a filename")

    return null
  }

  if (!isPlainBasename(filename)) {
    err(`verdict filename "${filename}" must be a plain basename`)

    return null
  }

  return { filename }
}

/** timeoutMs bounds, shell exit codes and the verdict slot (baseline order). */
export const readLimits = (
  raw: Record<string, unknown>,
  runtime: ScriptRuntime | null,
  err: (message: string) => void,
): LimitFacts => {
  const timeoutMs = readTimeout(raw, err)
  const exitCodes = readExitCodes(raw.exitCodes, err)

  if (exitCodes !== null && runtime !== null && runtime !== "shell") {
    err("exitCodes is only legal on the shell runtime")
  }

  return { timeoutMs, exitCodes, verdict: readVerdict(raw.verdict, err) }
}

/** One `extraFiles` entry: a valid artifact kind and a one-level glob. */
const readExtraFileEntry = (
  entry: unknown,
  portId: string,
  err: (message: string) => void,
): ScriptExtraFile | undefined => {
  const kind = isObject(entry) ? trimmed(entry.kind) : ""
  const glob = isObject(entry) ? trimmed(entry.glob) : ""

  if (!SCRIPT_EXTRA_KIND_RE.test(kind)) {
    err(`outputs.${portId}: extraFiles kind "${kind}" is not a valid artifact kind`)

    return undefined
  }

  if (!SCRIPT_EXTRA_GLOB_RE.test(glob) || glob.includes("..")) {
    err(
      `outputs.${portId}: extraFiles glob "${glob}" must be "<dir>/<name-or-*pattern>" under the pipeline dir`,
    )

    return undefined
  }

  return { kind, glob }
}

/** Optional `extraFiles: [{ kind, glob }]` on a NON-void output port. Baseline
 *  `readExtraFiles` caps the list at `MAX_EXTRA_FILES` (8) entries. */
export const readExtraFiles = (input: {
  readonly raw: unknown
  readonly portId: string
  readonly type: ScriptPortType
  readonly err: (message: string) => void
}): readonly ScriptExtraFile[] | undefined => {
  const { raw, portId, type, err } = input

  if (raw === undefined) {
    return undefined
  }

  if (type === "void") {
    err(`outputs.${portId}: void ports carry no extraFiles`)

    return undefined
  }

  if (!Array.isArray(raw) || raw.length > MAX_EXTRA_FILES) {
    err(`outputs.${portId}: extraFiles must be an array of at most ${MAX_EXTRA_FILES} entries`)

    return undefined
  }

  const files: ScriptExtraFile[] = []

  for (const entry of raw) {
    const file = readExtraFileEntry(entry, portId, err)

    if (file !== undefined) {
      files.push(file)
    }
  }

  return files
}

const mockOutputErrors = (value: unknown, outputs: readonly Port[]): string[] => {
  if (!isObject(value)) {
    return ["mock.outputs must be an object keyed by output port id"]
  }

  const errors: string[] = []
  const byId = new Map(outputs.map((port) => [port.id, port] as const))

  for (const [id, spec] of Object.entries(value)) {
    const port = byId.get(id)

    if (port === undefined) {
      errors.push(`mock.outputs.${id}: not a declared output port`)
    } else if (port.type === "void") {
      errors.push(`mock.outputs.${id}: void ports carry no text`)
    } else if (!isObject(spec) || typeof spec.text !== "string") {
      errors.push(`mock.outputs.${id}: must be { text: string }`)
    }
  }

  return errors
}

/** The sidecar `mock` shape against the declared outputs (baseline `mockErrors`). */
export const mockErrors = (mock: unknown, outputs: readonly Port[]): string[] => {
  if (!isObject(mock)) {
    return ["mock must be an object { summary?, verdict?, outputs? }"]
  }

  const errors: string[] = []

  if (mock.summary !== undefined && typeof mock.summary !== "string") {
    errors.push("mock.summary must be a string")
  }

  if (
    mock.verdict !== undefined &&
    (!isObject(mock.verdict) || !Array.isArray(mock.verdict.issues))
  ) {
    errors.push("mock.verdict must be { issues: [...] }")
  }

  if (mock.outputs !== undefined) {
    errors.push(...mockOutputErrors(mock.outputs, outputs))
  }

  return errors
}
