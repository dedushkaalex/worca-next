import {
  PARAMS_PORT,
  WIRABLE_PARAM_TYPES,
  type Port,
  type ScriptParamDecl,
} from "@worca-next/contracts"
import { isObject } from "./types.ts"

/** The resolved registry facts V22 reads. The generic `PortsResolution.meta`
 *  only declares `placeable`/`verdict`, so a script rule takes the wider view:
 *  V22 validates `config.params`/`config.ports` against the sidecar. */
export interface ScriptSidecarMeta {
  readonly params: readonly ScriptParamDecl[]
  readonly ports?: "config"
}

/** A ports resolution as V22 sees it: the same five fields, with the registry
 *  entry left as `unknown` data so the rule validates it instead of trusting it. */
export interface ScriptPorts {
  readonly known: boolean
  readonly ported: boolean
  readonly inputs: readonly Port[]
  readonly outputs: readonly Port[]
  readonly meta?: unknown
}

const stringListOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []

const paramDeclOf = (value: unknown): ScriptParamDecl | undefined => {
  if (!isObject(value) || typeof value.id !== "string" || typeof value.type !== "string") {
    return undefined
  }

  const base = { id: value.id, type: value.type, required: Boolean(value.required) }
  const withDefault = value.default === undefined ? base : { ...base, default: value.default }

  if (value.type === "enum") {
    return { ...withDefault, options: stringListOf(value.options) }
  }

  return withDefault
}

const paramsOf = (value: unknown): readonly ScriptParamDecl[] => {
  if (!Array.isArray(value)) {
    return []
  }

  const declared: ScriptParamDecl[] = []

  for (const entry of value) {
    const param = paramDeclOf(entry)

    if (param !== undefined) {
      declared.push(param)
    }
  }

  return declared
}

/** The sidecar facts V22 needs from a resolved ports `meta`; empty when absent. */
export const scriptMetaOf = (meta: unknown): ScriptSidecarMeta => {
  if (!isObject(meta)) {
    return { params: [] }
  }

  const params = paramsOf(meta.params)

  return meta.ports === "config" ? { params, ports: "config" } : { params }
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

/** Empty string when `value` fits the param's type, else the reason (baseline `paramValueError`). */
export const paramValueError = (param: ScriptParamDecl, value: unknown): string => {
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

/** Param declarations a wire may set (baseline `wirableParams`). */
export const wirableParams = (meta: ScriptSidecarMeta): readonly ScriptParamDecl[] =>
  meta.params.filter((param) => WIRABLE_PARAM_TYPES.includes(param.type))

/** True for the engine-owned `params` input: the declared `Port` type does not
 *  carry the `engine` marker, so a resolved port is read as data. */
export const isEngineParamsPort = (port: unknown): boolean =>
  isObject(port) && port.id === PARAMS_PORT.id && port.engine === PARAMS_PORT.engine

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
