import {
  AWAIT_PORT_ID,
  FILENAME_TOKENS,
  MAX_PORTS_PER_SIDE,
  OUTPUT_WHEN,
  PORT_ID_RE,
  SCRIPT_PORT_TYPES,
  type ScriptInputPort,
  type ScriptOutputPort,
  type ScriptPortType,
} from "@worca-next/contracts"
import { readExtraFiles } from "./script-meta-facts.ts"
import { isObject } from "./types.ts"

/** Script port readers (the baseline's agent-meta readers with the script
 *  grammar): an agent port minus the prompt-side fields `as`, `directive` and
 *  `expands`. The readers collect errors; they never throw. */

type OutputWhen = (typeof OUTPUT_WHEN)[number]
type OutputStore = "run" | "project"

const STORE_VALUES: readonly string[] = Object.freeze(["run", "project"])
const WHEN_VALUES: readonly string[] = OUTPUT_WHEN
const FILENAME_TOKEN_SET: ReadonlySet<string> = new Set(FILENAME_TOKENS)

const PORT_TYPE_VALUES: readonly string[] = SCRIPT_PORT_TYPES

const isScriptPortType = (value: unknown): value is ScriptPortType =>
  typeof value === "string" && PORT_TYPE_VALUES.includes(value)

const isOutputWhen = (value: unknown): value is OutputWhen =>
  typeof value === "string" && WHEN_VALUES.includes(value)

const isOutputStore = (value: unknown): value is OutputStore =>
  typeof value === "string" && STORE_VALUES.includes(value)

const trimmed = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

const nonEmpty = (value: unknown): string =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : ""

interface PortHead {
  readonly id: string
  readonly type: ScriptPortType
  readonly label?: string
  readonly description?: string
  /** The parsed declaration this head describes (never copied into the meta). */
  readonly entry: Record<string, unknown>
}

interface PortHeadInput {
  readonly raw: unknown
  readonly side: "inputs" | "outputs"
  readonly seen: Set<string>
  readonly err: (message: string) => void
}

interface PortIdResult {
  readonly id: string
  readonly entry: Record<string, unknown>
}

/** The trimmed id of one port declaration, before the duplicate check. */
const readPortKey = (input: PortHeadInput): PortIdResult | undefined => {
  const { raw, side, err } = input

  if (Array.isArray(raw)) {
    // Baseline `typeof === 'object'` lets an array through to the id rule.
    err(`${side}: bad port id ""`)

    return undefined
  }

  if (!isObject(raw)) {
    err(`${side}: each port must be an object`)

    return undefined
  }

  const id = trimmed(raw.id)

  if (id === AWAIT_PORT_ID) {
    err(
      `${side}: port id "${AWAIT_PORT_ID}" is reserved — the engine synthesizes the await gate port on every agent node`,
    )

    return undefined
  }

  if (!PORT_ID_RE.test(id)) {
    err(`${side}: bad port id "${id}"`)

    return undefined
  }

  return { id, entry: raw }
}

/** A port id: present, a port id, not the reserved await gate, declared once. */
const readPortId = (input: PortHeadInput): PortIdResult | undefined => {
  const keyed = readPortKey(input)

  if (keyed === undefined) {
    return undefined
  }

  const { seen, err, side } = input

  if (seen.has(keyed.id)) {
    err(`${side}: duplicate port id "${keyed.id}"`)

    return undefined
  }

  seen.add(keyed.id)

  return keyed
}

/** A port head plus its optional label/description; the void rule is per side. */
const readPortHead = (input: PortHeadInput): PortHead | undefined => {
  const identified = readPortId(input)

  if (identified === undefined) {
    return undefined
  }

  const { entry } = identified
  const type = entry.type

  if (!isScriptPortType(type)) {
    input.err(`${input.side}.${identified.id}: type must be one of ${SCRIPT_PORT_TYPES.join(", ")}`)

    return undefined
  }

  if (type === "void" && (entry.filename !== undefined || entry.store !== undefined)) {
    input.err(`${input.side}.${identified.id}: void ports carry no filename or store`)
  }

  const label = nonEmpty(entry.label)
  const description = nonEmpty(entry.description)

  return {
    id: identified.id,
    type,
    entry,
    ...(label === "" ? {} : { label }),
    ...(description === "" ? {} : { description }),
  }
}

interface ScriptInputInput {
  readonly head: PortHead
  readonly err: (message: string) => void
  readonly warn: (message: string) => void
}

/** One script input: `loop` forces `required:false`; prompt-side fields are refused. */
const scriptInputOf = (input: ScriptInputInput): ScriptInputPort => {
  const { head, err, warn } = input
  const entry = head.entry
  const { entry: _entry, ...shape } = head
  const loop = Boolean(entry.loop)
  let required = entry.required === undefined ? true : Boolean(entry.required)

  if (loop && required) {
    warn(
      `[agent-registry] inputs.${head.id}: loop:true forces required:false (a loop receiver is never a barrier)`,
    )

    required = false
  }

  for (const field of ["as", "directive", "expands"] as const) {
    if (entry[field] !== undefined) {
      err(`inputs.${head.id}: ${field} is a prompt-side field — a script input does not take it`)
    }
  }

  return { ...shape, required, ...(loop ? { loop: true } : {}) }
}

/** Script inputs: the fixed-sidecar grammar (no prompt fields, no default `as`). */
export const readScriptInputs = (
  raw: unknown,
  err: (message: string) => void,
  warn: (message: string) => void,
): ScriptInputPort[] => {
  if (!Array.isArray(raw)) {
    err("inputs must be an array")

    return []
  }

  if (raw.length > MAX_PORTS_PER_SIDE) {
    err(`inputs: at most ${MAX_PORTS_PER_SIDE} ports per side (got ${raw.length})`)
  }

  const seen = new Set<string>()
  const inputs: ScriptInputPort[] = []

  for (const entry of raw) {
    const head = readPortHead({ raw: entry, side: "inputs", seen, err })

    if (head !== undefined) {
      inputs.push(scriptInputOf({ head, err, warn }))
    }
  }

  return inputs
}

interface OutputWhenInput {
  readonly head: PortHead
  readonly hasVerdict: boolean
  readonly err: (message: string) => void
}

/** The `when` rule: a non-always value needs the sidecar's verdict. */
const outputWhenField = (input: OutputWhenInput): { readonly when?: OutputWhen } => {
  const { head, hasVerdict, err } = input
  const whenRaw = head.entry.when
  const when = whenRaw === undefined ? "always" : whenRaw

  if (!isOutputWhen(when)) {
    err(`outputs.${head.id}: when must be one of ${WHEN_VALUES.join(", ")}`)

    return {}
  }

  if (when !== "always" && !hasVerdict) {
    err(`outputs.${head.id}: when "${when}" requires the script to declare verdict: { filename }`)
  }

  return { when }
}

interface ArtifactInput {
  readonly entry: Record<string, unknown>
  readonly head: PortHead
  readonly err: (message: string) => void
}

/** A non-void output's filename template, or undefined when it is invalid. */
const outputFilename = (input: ArtifactInput): string | undefined => {
  const { entry, head, err } = input
  const filename = trimmed(entry.filename)

  const tokens = [...filename.matchAll(/\{([^}]*)\}/gu)]
    .map((match) => match[1])
    .filter((token) => token !== undefined && !FILENAME_TOKEN_SET.has(token))

  if (filename === "") {
    err(`outputs.${head.id}: ${head.type} outputs require a filename template`)
  } else if (/[\\/]/u.test(filename) || filename.includes("..")) {
    err(`outputs.${head.id}: filename "${filename}" must be a plain basename`)
  } else if (tokens.length > 0) {
    err(
      `outputs.${head.id}: filename "${filename}" uses unknown token(s) ${tokens.map((token) => `{${token}}`).join(", ")}`,
    )
  } else {
    return filename
  }

  return undefined
}

/** A non-void output's filename template, store and artifact kind. */
const outputArtifactFields = (
  input: ArtifactInput,
): {
  readonly filename?: string
  readonly store?: OutputStore
  readonly artifactKind: string
} => {
  const { entry, head, err } = input
  const resolved = outputFilename(input)

  const storeRaw = entry.store === undefined ? "run" : entry.store
  const store = isOutputStore(storeRaw) ? storeRaw : undefined

  if (store === undefined) {
    err(`outputs.${head.id}: store must be one of ${STORE_VALUES.join(", ")}`)
  }

  return {
    ...(resolved === undefined ? {} : { filename: resolved }),
    ...(store === undefined ? {} : { store }),
    artifactKind: nonEmpty(entry.artifactKind) || head.id,
  }
}

interface OutputPortInput {
  readonly head: PortHead
  readonly hasVerdict: boolean
  readonly err: (message: string) => void
}

/** One normalized output: `when` + (non-void) artifact fields + extra files. */
const outputPortOf = (input: OutputPortInput): ScriptOutputPort => {
  const { head, hasVerdict, err } = input
  const { entry: _entry, ...shape } = head
  const when = outputWhenField({ head, hasVerdict, err })

  const extraFiles = readExtraFiles({
    raw: head.entry.extraFiles,
    portId: head.id,
    type: head.type,
    err,
  })

  const fileFields = extraFiles === undefined ? {} : { extraFiles }

  if (head.type === "void") {
    return { ...shape, ...when, ...fileFields }
  }

  const artifact = outputArtifactFields({ entry: head.entry, head, err })

  return { ...shape, ...when, ...artifact, ...fileFields }
}

/** Script outputs: zero allowed, `when` needs a verdict, non-void ports carry
 *  a filename template/store/artifact kind. */
export const readScriptOutputs = (
  raw: unknown,
  hasVerdict: boolean,
  err: (message: string) => void,
): ScriptOutputPort[] => {
  if (!Array.isArray(raw)) {
    err("outputs must be an array")

    return []
  }

  if (raw.length > MAX_PORTS_PER_SIDE) {
    err(`outputs: at most ${MAX_PORTS_PER_SIDE} ports per side (got ${raw.length})`)
  }

  const seen = new Set<string>()
  const outputs: ScriptOutputPort[] = []

  for (const entry of raw) {
    const head = readPortHead({ raw: entry, side: "outputs", seen, err })

    if (head !== undefined) {
      outputs.push(outputPortOf({ head, hasVerdict, err }))
    }
  }

  return outputs
}

/** Two outputs may share one filename template only with an identical type. */
export const sharedFilenameRule = (
  outputs: readonly ScriptOutputPort[],
  err: (message: string) => void,
): void => {
  const typeByTemplate = new Map<string, ScriptPortType>()

  for (const port of outputs) {
    const filename = port.filename

    if (typeof filename !== "string") {
      continue
    }

    const previous = typeByTemplate.get(filename)

    if (previous === undefined) {
      typeByTemplate.set(filename, port.type)
    } else if (previous !== port.type) {
      err(`outputs: filename template "${filename}" is shared by ports of different types`)
    }
  }
}
