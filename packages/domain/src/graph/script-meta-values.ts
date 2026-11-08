import {
  CODE_LANGUAGES,
  MAX_PARAMS,
  PARAM_TYPES,
  PLATFORM_KEYS,
  PORT_ID_RE,
  type CodeLanguage,
  type ParamType,
  type ScriptExitCodes,
  type ScriptParam,
  type ScriptPlatformValue,
  type ScriptVerdict,
} from "@worca-next/contracts"
import { isObject } from "./types.ts"

/** Script sidecar VALUE readers (baseline `script-meta.mjs` plus the agent-meta
 *  readers it reuses): per-platform values, param declarations, exit codes and
 *  the verdict slot. Every problem is a verbatim sentence in the error callback;
 *  nothing throws. */

const trimmed = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

const isCodeLanguage = (value: unknown): value is CodeLanguage =>
  typeof value === "string" && CODE_LANGUAGES.includes(value)

const isParamType = (value: unknown): value is ParamType =>
  typeof value === "string" && PARAM_TYPES.includes(value)

const PLATFORM_MAP_HINT =
  "must be a string or a per-platform map { default, win32?, darwin?, linux? }"

/** The `{ default, win32?, darwin?, linux? }` form of a per-platform value. */
const readPlatformMap = (
  raw: Record<string, unknown>,
  input: PlatformReadInput,
): ScriptPlatformValue | null => {
  const { field, err, check, what } = input
  const out: Partial<Record<string, string>> = {}
  let bad = false

  for (const [platform, value] of Object.entries(raw)) {
    if (!PLATFORM_KEYS.includes(platform)) {
      err(`${field}: unknown platform "${platform}" — expected default, win32, darwin or linux`)
      bad = true
    } else if (typeof value !== "string" || !check(value)) {
      err(`${field}.${platform} ${what}`)
      bad = true
    } else {
      out[platform] = value.trim()
    }
  }

  const fallback = out.default

  if (fallback === undefined) {
    err(`${field}: a per-platform map needs a default entry`)

    return null
  }

  return bad ? null : { ...out, default: fallback }
}

interface PlatformReadInput {
  readonly raw: unknown
  readonly field: string
  readonly err: (message: string) => void
  readonly check: (value: string) => boolean
  readonly what: string
}

/** A per-platform value: a string, or `{ default, win32?, darwin?, linux? }`
 *  (baseline `readPlatformValue`). */
export const readPlatformValue = (input: PlatformReadInput): ScriptPlatformValue | null => {
  const { raw, field, err, check, what } = input

  if (raw === undefined || raw === null) {
    return null
  }

  if (typeof raw === "string") {
    if (check(raw)) {
      return raw.trim()
    }

    err(`${field} ${what}`)

    return null
  }

  if (!isObject(raw)) {
    err(`${field} ${PLATFORM_MAP_HINT}`)

    return null
  }

  return readPlatformMap(raw, input)
}

interface ParamIdInput {
  readonly entry: Record<string, unknown>
  readonly seen: Set<string>
  readonly err: (message: string) => void
}

/** A param's id: present, a port id, and declared once. */
const readParamId = (input: ParamIdInput): string | undefined => {
  const { entry, seen, err } = input
  const id = trimmed(entry.id)

  if (!PORT_ID_RE.test(id)) {
    err(`params: bad param id "${id}"`)

    return undefined
  }

  if (seen.has(id)) {
    err(`params: duplicate param id "${id}"`)

    return undefined
  }

  seen.add(id)

  return id
}

type MutableParam = { -readonly [K in keyof ScriptParam]: ScriptParam[K] }

interface ParamRuleInput {
  readonly entry: Record<string, unknown>
  readonly param: MutableParam
  readonly err: (message: string) => void
}

/** Enum params need a non-empty string option list. */
const applyEnumOptions = (input: ParamRuleInput): void => {
  const { entry, param, err } = input

  const options = Array.isArray(entry.options)
    ? entry.options.filter(
        (option): option is string => typeof option === "string" && option.trim() !== "",
      )
    : []

  if (options.length === 0) {
    err(`params.${param.id}: enum params need a non-empty options list of strings`)
  }

  param.options = options
}

/** Code params declare `js` or `python` (an absent language defaults to `js`). */
const applyCodeLanguage = (input: ParamRuleInput): void => {
  const { entry, param, err } = input

  if (!isCodeLanguage(entry.language)) {
    err(
      `params.${param.id}: code params need language ${CODE_LANGUAGES.map((language) => `"${language}"`).join(" or ")}`,
    )
  }

  param.language = isCodeLanguage(entry.language) ? entry.language : "js"
}

/** A `default` must fit the param's own type. */
const applyDefault = (input: ParamRuleInput): void => {
  const { entry, param, err } = input

  if (entry.default === undefined) {
    return
  }

  const bad = paramValueError(param, entry.default)

  if (bad === "") {
    param.default = entry.default
  } else {
    err(`params.${param.id}: default ${bad}`)
  }
}

/** One param declaration (id/type required; enum, code and default rules follow). */
const readParam = (input: {
  readonly entry: Record<string, unknown>
  readonly id: string
  readonly err: (message: string) => void
}): ScriptParam | undefined => {
  const { entry, id, err } = input

  if (!isParamType(entry.type)) {
    err(`params.${id}: type must be one of ${PARAM_TYPES.join(", ")}`)

    return undefined
  }

  const label = trimmed(entry.label)
  const description = trimmed(entry.description)

  const param: MutableParam = {
    id,
    type: entry.type,
    required: Boolean(entry.required),
    ...(label === "" ? {} : { label }),
    ...(description === "" ? {} : { description }),
  }

  if (entry.type === "enum") {
    applyEnumOptions({ entry, param, err })
  }

  if (entry.type === "code") {
    applyCodeLanguage({ entry, param, err })
  }

  applyDefault({ entry, param, err })

  return param
}

const appendParam = (input: {
  readonly entry: unknown
  readonly seen: Set<string>
  readonly params: ScriptParam[]
  readonly err: (message: string) => void
}): void => {
  const { entry, seen, params, err } = input

  if (!isObject(entry)) {
    err("params: each param must be an object")

    return
  }

  const id = readParamId({ entry, seen, err })

  if (id === undefined) {
    return
  }

  const param = readParam({ entry, id, err })

  if (param !== undefined) {
    params.push(param)
  }
}

const paramList = (raw: unknown, err: (message: string) => void): readonly unknown[] | null => {
  if (raw === undefined) {
    return []
  }

  if (!Array.isArray(raw)) {
    err("params must be an array")

    return null
  }

  if (raw.length > MAX_PARAMS) {
    err(`params: at most ${MAX_PARAMS} params (got ${raw.length})`)
  }

  const list: readonly unknown[] = raw

  return list
}

/** Param declarations (baseline `readParams`). */
export const readParams = (raw: unknown, err: (message: string) => void): ScriptParam[] => {
  const list = paramList(raw, err)

  if (list === null) {
    return []
  }

  const seen = new Set<string>()
  const params: ScriptParam[] = []

  for (const entry of list) {
    appendParam({ entry, seen, params, err })
  }

  return params
}

const isExitCode = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255

/** One exit-code side: a list of integers 0..255, deduplicated. */
const readExitSide = (
  raw: Record<string, unknown>,
  side: "clean" | "blocking",
  err: (message: string) => void,
): number[] | null => {
  const value = raw[side]

  if (!Array.isArray(value)) {
    err(`exitCodes.${side} must be a list of integers 0..255`)

    return null
  }

  const list: readonly unknown[] = value
  const codes = list.filter((entry) => isExitCode(entry))

  if (codes.length !== list.length) {
    err(`exitCodes.${side} must be a list of integers 0..255`)

    return null
  }

  return [...new Set(codes)]
}

const readExitCodesOf = (
  raw: Record<string, unknown>,
  err: (message: string) => void,
): ScriptExitCodes | null => {
  const clean = readExitSide(raw, "clean", err)
  const blocking = readExitSide(raw, "blocking", err)

  if (clean === null || blocking === null) {
    return null
  }

  const both = clean.filter((code) => blocking.includes(code))

  if (both.length > 0) {
    err(`exitCodes: ${both.join(", ")} listed as both clean and blocking`)

    return null
  }

  return { clean, blocking }
}

/** Shell exit mapping (baseline `readExitCodes`). */
export const readExitCodes = (
  raw: unknown,
  err: (message: string) => void,
): ScriptExitCodes | null => {
  if (raw === undefined) {
    return null
  }

  if (!isObject(raw)) {
    err("exitCodes must be { clean: int[], blocking: int[] }")

    return null
  }

  return readExitCodesOf(raw, err)
}

/** The verdict slot: a plain-basename `filename` (baseline `readVerdict`). */
export const readVerdict = (raw: unknown, err: (message: string) => void): ScriptVerdict | null => {
  if (raw === undefined) {
    return null
  }

  const filename = isObject(raw) ? trimmed(raw.filename) : ""

  if (filename === "") {
    err("verdict must be an object with a filename")

    return null
  }

  if (/[\\/]/u.test(filename) || filename.includes("..")) {
    err(`verdict filename "${filename}" must be a plain basename`)

    return null
  }

  return { filename }
}

const textValueError = (value: unknown): string =>
  typeof value === "string" ? "" : `must be a string (got ${JSON.stringify(value)})`

const numberValueError = (value: unknown): string =>
  typeof value === "number" && Number.isFinite(value)
    ? ""
    : `must be a finite number (got ${JSON.stringify(value)})`

const booleanValueError = (value: unknown): string =>
  typeof value === "boolean" ? "" : `must be true or false (got ${JSON.stringify(value)})`

const enumValueError = (options: readonly string[], value: unknown): string =>
  typeof value === "string" && options.includes(value)
    ? ""
    : `must be one of ${options.join(", ")} (got ${JSON.stringify(value)})`

/** The param facts `paramValueError` reads; a full `ScriptParamDecl` fits it. */
export interface ParamValueLike {
  readonly type: string
  readonly options?: readonly string[] | undefined
}

/** Empty string when `value` fits the param's type, else the reason (baseline `paramValueError`). */
export const paramValueError = (param: ParamValueLike, value: unknown): string => {
  switch (param.type) {
    case "string":
    case "command":
    case "code":
      return textValueError(value)
    case "number":
      return numberValueError(value)
    case "boolean":
      return booleanValueError(value)
    case "enum":
      return enumValueError(param.options ?? [], value)
    default:
      return `has an unknown param type ${JSON.stringify(param.type)}`
  }
}
