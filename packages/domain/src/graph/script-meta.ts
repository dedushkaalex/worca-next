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

/** Param types a WIRE may set (baseline `wirableParams`). */
export const wirableParams = (meta: ScriptSidecarMeta): readonly ScriptParamDecl[] =>
  meta.params.filter((param) => WIRABLE_PARAM_TYPES.includes(param.type))

/** True for the engine-owned `params` input: the declared `Port` type does not
 *  carry the `engine` marker, so a resolved port is read as data. */
export const isEngineParamsPort = (port: unknown): boolean =>
  isObject(port) && port.id === PARAMS_PORT.id && port.engine === PARAMS_PORT.engine

export { paramValueError, readParams } from "./script-meta-values.ts"
export { mockErrors } from "./script-meta-facts.ts"
export { normalizeScriptMeta, type NormalizedScriptMetaResult } from "./script-meta-normalize.ts"
