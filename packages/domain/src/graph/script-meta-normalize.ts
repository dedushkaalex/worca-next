import {
  SCRIPT_COLORS,
  SCRIPT_DOMAIN_RE,
  type NormalizedScriptMeta,
  type ScriptInputPort,
  type ScriptOutputPort,
  type ScriptColor,
  type ScriptRuntime,
} from "@worca-next/contracts"
import { readScriptInputs, readScriptOutputs, sharedFilenameRule } from "./script-meta-ports.ts"
import {
  mockErrors,
  readIdentity,
  readLimits,
  readRuntimeFacts,
  type IdentityFacts,
  type LimitFacts,
  type RuntimeFacts,
} from "./script-meta-facts.ts"
import { isObject } from "./types.ts"

/** The script sidecar normalizer (baseline `normalizeScriptMeta`): defaults
 *  materialized, every problem a baseline-verbatim sentence, best-effort `meta`
 *  even with errors (baseline contract; meaningful when `errors` is empty). */

interface PortsFacts {
  readonly configPorts: boolean
  readonly inputs: readonly ScriptInputPort[] | null
  readonly outputs: readonly ScriptOutputPort[] | null
  readonly defaultPorts: ScriptPortsPair | null
}

/** Fixed sidecar ports, or the `ports: "config"` variant with its `defaultPorts`. */
const readPorts = (input: {
  readonly raw: Record<string, unknown>
  readonly hasVerdict: boolean
  readonly err: (message: string) => void
  readonly warn: (message: string) => void
}): PortsFacts => {
  const { raw, hasVerdict, err, warn } = input
  const configPorts = raw.ports === "config"

  if (raw.ports !== undefined && !configPorts) {
    err('ports must be the literal "config" (or absent, with inputs/outputs declared)')
  }

  if (!configPorts) {
    const inputs = readScriptInputs(raw.inputs, err, warn)
    const outputs = readScriptOutputs(raw.outputs, hasVerdict, err)

    sharedFilenameRule(outputs, err)

    return { configPorts, inputs, outputs, defaultPorts: null }
  }

  if (raw.inputs !== undefined || raw.outputs !== undefined) {
    err('ports: "config" and inputs/outputs are mutually exclusive')
  }

  // Baseline passes a no-op warn here (readConfigPorts -> readInputs), so the
  // config-port loop coercion is silent; the sidecar's own inputs path warns.
  const config = readConfigPorts(raw.defaultPorts, { hasVerdict })

  for (const message of config.errors) {
    err(`defaultPorts: ${message}`)
  }

  return { configPorts, inputs: null, outputs: null, defaultPorts: config.ports }
}

/** The `mock` shape against the outputs the sidecar actually declares. */
const readMock = (
  input: { readonly raw: Record<string, unknown>; readonly ports: PortsFacts },
  err: (message: string) => void,
): unknown => {
  const { raw, ports } = input

  if (raw.mock === undefined || raw.mock === null) {
    return null
  }

  const outputs = ports.configPorts ? (ports.defaultPorts?.outputs ?? []) : (ports.outputs ?? [])
  const problems = mockErrors(raw.mock, outputs)

  for (const message of problems) {
    err(message)
  }

  return problems.length > 0 ? null : raw.mock
}

const colorField = (raw: Record<string, unknown>): ScriptColor =>
  SCRIPT_COLORS.find((color) => color === raw.color) ?? "amber"

const domainField = (raw: Record<string, unknown>): string =>
  typeof raw.domain === "string" && SCRIPT_DOMAIN_RE.test(raw.domain) ? raw.domain : "general"

/** Baseline `raw.placeable !== undefined && !raw.placeable`: any falsy value
 *  (false, 0, "", null) materializes `placeable: false`, exactly like the oracle. */
const placeableField = (raw: Record<string, unknown>): { readonly placeable?: false } =>
  raw.placeable !== undefined && !raw.placeable ? { placeable: false } : {}

const portsField = (
  ports: PortsFacts,
): Pick<NormalizedScriptMeta, "ports" | "defaultPorts" | "inputs" | "outputs"> =>
  ports.configPorts
    ? { ports: "config", defaultPorts: ports.defaultPorts ?? { inputs: [], outputs: [] } }
    : { inputs: ports.inputs ?? [], outputs: ports.outputs ?? [] }

interface MetaInput {
  readonly raw: Record<string, unknown>
  readonly identity: IdentityFacts
  readonly runtime: ScriptRuntime | null
  readonly runtimeFacts: RuntimeFacts
  readonly limits: LimitFacts
  readonly ports: PortsFacts
  readonly mock: unknown
}

const textFields = (
  raw: Record<string, unknown>,
  fallbackDisplayName: string,
): Pick<NormalizedScriptMeta, "displayName" | "description" | "color" | "icon" | "domain"> => {
  const displayName = typeof raw.displayName === "string" ? raw.displayName.trim() : ""

  return {
    displayName: displayName === "" ? fallbackDisplayName : displayName,
    description: typeof raw.description === "string" ? raw.description : "",
    color: colorField(raw),
    icon: typeof raw.icon === "string" ? raw.icon : "",
    domain: domainField(raw),
  }
}

/** Materialize the normalized meta: built best-effort even when the sidecar has
 *  errors (baseline contract); the canonical shape is the error-free one. */
const buildMeta = (input: MetaInput): NormalizedScriptMeta => {
  const { raw, identity, runtime, runtimeFacts, limits, ports, mock } = input
  const createdBy = typeof raw.createdBy === "string" ? raw.createdBy.trim() : ""
  const updatedBy = typeof raw.updatedBy === "string" ? raw.updatedBy.trim() : ""

  const base: NormalizedScriptMeta = {
    metaVersion: 2,
    key: identity.key,
    ...textFields(raw, identity.key),
    order: identity.order,
    runtime,
    file: runtimeFacts.file,
    command: runtimeFacts.command,
    timeoutMs: limits.timeoutMs,
    params: runtimeFacts.params,
    portSummary: "",
    ...(limits.exitCodes === null ? {} : { exitCodes: limits.exitCodes }),
    ...portsField(ports),
    ...(limits.verdict === null ? {} : { verdict: limits.verdict }),
    ...(mock === null ? {} : { mock }),
    ...placeableField(raw),
    ...(createdBy === "" ? {} : { createdBy }),
    ...(updatedBy === "" ? {} : { updatedBy }),
  }

  return {
    ...base,
    portSummary: derivePortSummary(
      ports.configPorts ? (base.defaultPorts ?? { inputs: [], outputs: [] }) : base,
    ),
  }
}

export interface NormalizedScriptMetaResult {
  readonly meta: NormalizedScriptMeta | null
  readonly errors: string[]
  readonly warnings: string[]
}

interface Facts {
  readonly identity: IdentityFacts
  readonly runtimeFacts: RuntimeFacts
  readonly limits: LimitFacts
  readonly ports: PortsFacts
  readonly mock: unknown
}

/** Every field reader in the baseline's order (ports and mock need the verdict). */
const collectFacts = (
  raw: Record<string, unknown>,
  err: (message: string) => void,
  warn: (message: string) => void,
): Facts => {
  const identity = readIdentity(raw, err)
  const runtimeFacts = readRuntimeFacts(raw, err)
  const limits = readLimits(raw, runtimeFacts.runtime, err)
  const ports = readPorts({ raw, hasVerdict: limits.verdict !== null, err, warn })
  const mock = readMock({ raw, ports }, err)

  return { identity, runtimeFacts, limits, ports, mock }
}

/**
 * Normalize one script sidecar: defaults materialized, every problem a
 * baseline-verbatim sentence, best-effort `meta` even on errors (baseline
 * contract; `meta` is null only for a non-object input). Unknown RAW sidecar
 * keys are not copied into the normalized meta (the `ScriptMetaSchema` store
 * contract preserves unknown keys for forward-compatible round-trips).
 */
export const normalizeScriptMeta = (raw: unknown): NormalizedScriptMetaResult => {
  const errors: string[] = []
  const warnings: string[] = []

  if (!isObject(raw)) {
    return { meta: null, errors: ["meta must be an object"], warnings }
  }

  const err = (message: string): void => {
    errors.push(message)
  }

  const warn = (message: string): void => {
    warnings.push(message)
  }

  const facts = collectFacts(raw, err, warn)

  // Best-effort meta even with errors, like baseline `normalizeScriptMeta`; the
  // canonical valid shape is the error-free one.
  return {
    meta: buildMeta({
      raw,
      identity: facts.identity,
      runtime: facts.runtimeFacts.runtime,
      runtimeFacts: facts.runtimeFacts,
      limits: facts.limits,
      ports: facts.ports,
      mock: facts.mock,
    }),
    errors,
    warnings,
  }
}

export interface ScriptPortsPair {
  readonly inputs: readonly ScriptInputPort[]
  readonly outputs: readonly ScriptOutputPort[]
  readonly [key: string]: unknown
}

export interface ScriptConfigPortsResult {
  readonly ports: ScriptPortsPair | null
  readonly errors: readonly string[]
}

/** A placed node's `config.ports` for a `ports: "config"` sidecar (D14), or a
 *  sidecar's `defaultPorts`: read through the SAME readers as the sidecar's own
 *  ports. The verdict is the SIDECAR's. */
export const readConfigPorts = (
  raw: unknown,
  options: { readonly hasVerdict: boolean },
): ScriptConfigPortsResult => {
  if (!isObject(raw)) {
    return {
      ports: null,
      errors: ["ports config must be an object { inputs: [...], outputs: [...] }"],
    }
  }

  const errors: string[] = []

  const err = (message: string): void => {
    errors.push(message)
  }

  const inputs = readScriptInputs(raw.inputs, err, () => {})
  const outputs = readScriptOutputs(raw.outputs, options.hasVerdict, err)

  sharedFilenameRule(outputs, err)

  return { ports: errors.length > 0 ? null : { inputs, outputs }, errors }
}

interface SummaryPort {
  readonly id: string
  readonly type: string
  readonly [key: string]: unknown
}

const summaryIds = (ports: readonly SummaryPort[] | undefined): string[] => {
  const list = ports ?? []
  const nonVoid = list.filter((port) => port.type !== "void")

  return (nonVoid.length > 0 ? nonVoid : list).map((port) => port.id)
}

/** The palette one-liner; the non-void ids per side (an all-void side falls
 *  back to its declared ids so the sentence never degenerates). */
export const derivePortSummary = (meta: {
  readonly inputs?: readonly SummaryPort[] | undefined
  readonly outputs?: readonly SummaryPort[] | undefined
}): string => {
  const reads = summaryIds(meta.inputs)
  const writes = summaryIds(meta.outputs)

  if (writes.length === 0) {
    return reads.length > 0 ? `Reads ${reads.join(", ")}.` : ""
  }

  if (reads.length === 0) {
    return `Produces ${writes.join(", ")}.`
  }

  return `Reads ${reads.join(", ")}; produces ${writes.join(", ")}.`
}
