import {
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  PARAMS_PORT,
  WIRABLE_PARAM_TYPES,
  type GraphNode,
  type Port,
} from "@worca-next/contracts"
import {
  isEngineParamsPort,
  mockErrors,
  paramValueError,
  scriptMetaOf,
  wirableParams,
  type ScriptPorts,
  type ScriptSidecarMeta,
} from "./script-meta.ts"
import { isObject, type AddIssue } from "./types.ts"

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value)

const paramsOfConfig = (config: Record<string, unknown>): Record<string, unknown> =>
  isObject(config.params) ? config.params : {}

const declaredList = (meta: ScriptSidecarMeta): string =>
  meta.params.length > 0 ? meta.params.map((param) => param.id).join(", ") : "no params"

/** `config.params` itself: unknown ids and values that do not fit their type. */
const checkParamValues = (
  input: {
    node: GraphNode
    key: string
    config: Record<string, unknown>
    meta: ScriptSidecarMeta
  },
  add: AddIssue,
): void => {
  const { node, key, config, meta } = input

  if (config.params !== undefined && !isObject(config.params)) {
    add(`V22`, `script node '${node.id}' config.params must be an object`, { nodeId: node.id })
  }

  const byId = new Map(meta.params.map((param) => [param.id, param] as const))

  for (const [id, value] of Object.entries(paramsOfConfig(config))) {
    const declared = byId.get(id)

    if (declared === undefined) {
      add(
        `V22`,
        `script node '${node.id}' sets unknown param '${id}' — script "${key}" declares ${declaredList(meta)}`,
        { nodeId: node.id },
      )

      continue
    }

    const bad = paramValueError(declared, value)

    if (bad !== "") {
      add(`V22`, `script node '${node.id}' param '${id}': ${bad}`, { nodeId: node.id })
    }
  }
}

const enginePortOf = (ports: ScriptPorts): boolean =>
  ports.ported && ports.inputs.some((port) => isEngineParamsPort(port))

/** `config.paramsPort`: a boolean, and only meaningful where the engine port exists. */
const checkParamsPort = (
  input: {
    node: GraphNode
    key: string
    config: Record<string, unknown>
    meta: ScriptSidecarMeta
    ports: ScriptPorts
  },
  add: AddIssue,
): void => {
  const { node, key, config, meta, ports } = input
  const paramsPort = config.paramsPort

  if (paramsPort !== undefined && typeof paramsPort !== "boolean") {
    add(`V22`, `script node '${node.id}' config.paramsPort must be true or false`, {
      nodeId: node.id,
    })

    return
  }

  if (paramsPort !== true || !ports.ported || enginePortOf(ports)) {
    return
  }

  const message =
    wirableParams(meta).length > 0
      ? `script node '${node.id}' enables paramsPort but script "${key}" already declares an input named '${PARAMS_PORT.id}'`
      : `script node '${node.id}' enables paramsPort but script "${key}" declares no param a wire can set`

  add(`V22`, message, { nodeId: node.id })
}

/** A required param may be delivered by the wired engine port when a wire may set it. */
const checkRequiredParams = (
  input: {
    node: GraphNode
    config: Record<string, unknown>
    meta: ScriptSidecarMeta
    wireDelivers: boolean
  },
  add: AddIssue,
): void => {
  const { node, config, meta, wireDelivers } = input
  const values = paramsOfConfig(config)

  for (const param of meta.params) {
    if (wireDelivers && WIRABLE_PARAM_TYPES.includes(param.type)) {
      continue
    }

    // `=== true` is type-driven: `ScriptParamDecl.required` is optional because the
    // normalized param schema leaves it optional; false/undefined are both "not required".
    if (param.required === true && values[param.id] === undefined && param.default === undefined) {
      add(`V22`, `script node '${node.id}' is missing required param '${param.id}'`, {
        nodeId: node.id,
        incomplete: true,
      })
    }
  }
}

/** `config.ports` belongs only to a `ports: "config"` sidecar. */
const checkSidecarPorts = (
  input: {
    node: GraphNode
    key: string
    config: Record<string, unknown>
    meta: ScriptSidecarMeta
  },
  add: AddIssue,
): void => {
  const { node, key, config, meta } = input

  if (meta.ports !== "config" && config.ports !== undefined) {
    add(
      `V22`,
      `script node '${node.id}' carries config.ports but script "${key}" declares its ports in its sidecar`,
      { nodeId: node.id },
    )
  }
}

/** `config.mock` against the declared non-void outputs. */
const checkMockConfig = (
  input: { node: GraphNode; config: Record<string, unknown>; outputs: readonly Port[] },
  add: AddIssue,
): void => {
  const { node, config, outputs } = input

  if (config.mock === undefined) {
    return
  }

  for (const error of mockErrors(config.mock, outputs)) {
    add(`V22`, `script node '${node.id}' config.mock: ${error}`, { nodeId: node.id })
  }
}

/** `config.timeoutMs`: an integer within [1 s, 24 h]. */
const checkTimeoutMs = (
  input: { node: GraphNode; config: Record<string, unknown> },
  add: AddIssue,
): void => {
  const { node, config } = input
  const timeoutMs = config.timeoutMs

  if (timeoutMs === undefined) {
    return
  }

  if (!isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS) {
    add(
      `V22`,
      `script node '${node.id}' timeoutMs must be an integer >= ${MIN_TIMEOUT_MS} ms (got ${JSON.stringify(timeoutMs)})`,
      { nodeId: node.id },
    )
  } else if (timeoutMs > MAX_TIMEOUT_MS) {
    add(
      `V22`,
      `script node '${node.id}' timeoutMs must be at most ${MAX_TIMEOUT_MS} ms (24 h) (got ${timeoutMs})`,
      { nodeId: node.id },
    )
  }
}

interface ScriptNodeContext {
  readonly node: GraphNode
  readonly key: string
  readonly ports: ScriptPorts
  readonly config: Record<string, unknown>
  readonly meta: ScriptSidecarMeta
}

/** The node facts every V22 check needs, or `undefined` for a node V4 or V3 owns. */
const scriptContextOf = (input: {
  node: GraphNode
  portsOf: (nodeId: string) => ScriptPorts | undefined
}): ScriptNodeContext | undefined => {
  const key = input.node.key

  if (input.node.kind !== "script" || key === undefined || key === "") {
    return undefined
  }

  const ports = input.portsOf(input.node.id)

  // V4 owns an unresolved key.
  if (ports === undefined || !ports.known) {
    return undefined
  }

  const config = isObject(input.node.config) ? input.node.config : {}

  return { node: input.node, key, ports, config, meta: scriptMetaOf(ports.meta) }
}

const checkScriptNode = (
  input: { context: ScriptNodeContext; wiredInputs: ReadonlySet<string> },
  add: AddIssue,
): void => {
  const { node, key, ports, config, meta } = input.context

  const wireDelivers = enginePortOf(ports) && input.wiredInputs.has(`${node.id}.${PARAMS_PORT.id}`)

  checkParamValues({ node, key, config, meta }, add)
  checkParamsPort({ node, key, config, meta, ports }, add)
  checkRequiredParams({ node, config, meta, wireDelivers }, add)
  checkSidecarPorts({ node, key, config, meta }, add)
  checkMockConfig({ node, config, outputs: ports.ported ? ports.outputs : [] }, add)
  checkTimeoutMs({ node, config }, add)
}

/**
 * V22: script config (spec §9.1) against the sidecar — `params` values and
 * required declarations, the `paramsPort` opt-in, `config.ports` only where the
 * sidecar says "config", `mock` against the declared non-void outputs, and a
 * `timeoutMs` within [1 s, 24 h]. `incomplete` marks work-to-do (a required
 * param nobody set yet); a wired params port defers a required wirable param to
 * the runner.
 */
export const checkScriptConfig = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: (nodeId: string) => ScriptPorts | undefined
    wiredInputs: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  for (const node of input.nodes) {
    const context = scriptContextOf({ node, portsOf: input.portsOf })

    if (context !== undefined) {
      checkScriptNode({ context, wiredInputs: input.wiredInputs }, add)
    }
  }
}
