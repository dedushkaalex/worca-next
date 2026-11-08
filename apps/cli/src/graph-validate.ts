import {
  GraphTemplateSchema,
  KEYED_KINDS,
  type AgentMeta,
  type GraphNode,
  type GraphTemplate,
  type Port,
} from "@worca-next/contracts"
import { normalizeAgentMeta, normalizeScriptMeta, validateGraph } from "@worca-next/domain"
import type { PortsFn, PortsResolution, ValidationResult } from "@worca-next/domain"
import { Effect, FileSystem, Path, Schema, Stdio, Stream } from "effect"
import { UsageError } from "./errors.ts"

const META_SUFFIX = ".meta.json"

const firstLine = (value: string): string => value.split("\n")[0] ?? value

/** JSON.parse without throwing: an unreadable workflow is a usage error naming
 *  the file (`docs/product/cli-journey.md` §6.2). */
export const parseWorkflowJson = (
  label: string,
  text: string,
): Effect.Effect<unknown, UsageError> =>
  Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: (cause) =>
      new UsageError({ message: `${label} is not valid JSON: ${firstLine(String(cause))}` }),
  })

/** Read `-` from stdin, anything else from the filesystem. */
export const readWorkflowText = (
  file: string,
): Effect.Effect<string, UsageError, FileSystem.FileSystem | Stdio.Stdio> =>
  file === "-"
    ? Effect.gen(function* () {
        const stdio = yield* Stdio.Stdio

        return yield* Stream.decodeText(stdio.stdin).pipe(
          Stream.mkString,
          Effect.mapError(
            (error) =>
              new UsageError({ message: `cannot read stdin: ${firstLine(String(error))}` }),
          ),
        )
      })
    : Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem

        return yield* fs.readFileString(file).pipe(
          Effect.mapError(
            (error) =>
              new UsageError({
                message: `cannot read ${file}: ${firstLine(String(error))}`,
              }),
          ),
        )
      })

/** Decode the contract template; the first contract violation is the usage line. */
export const decodeWorkflow = (
  label: string,
  raw: unknown,
): Effect.Effect<GraphTemplate, UsageError> =>
  Schema.decodeUnknownEffect(GraphTemplateSchema)(raw).pipe(
    Effect.mapError(
      (cause) =>
        new UsageError({
          message: `${label} is not a v2 workflow template: ${firstLine(String(cause))}`,
        }),
    ),
  )

const flowPorts = (node: GraphNode): PortsResolution => {
  if (node.kind === "task") {
    return { known: true, ported: true, inputs: [], outputs: [{ id: "task", type: "md" }] }
  }

  if (node.kind === "end") {
    return {
      known: true,
      ported: true,
      inputs: [{ id: "result", type: "md", required: true }],
      outputs: [],
    }
  }

  // The domain validator's default gate arity (V12 minArity) when a card has no
  // explicit `config.arity`; the graph contract does not publish the default.
  const arity = typeof node.config?.arity === "number" ? node.config.arity : 2

  const inputs = Array.from({ length: arity }, (_, index) => ({
    id: `in${index + 1}`,
    type: "md" as const,
  }))

  return { known: true, ported: true, inputs, outputs: [{ id: "out", type: "md" }] }
}

const inputPortOf = (port: AgentMeta["inputs"][number]): Port => ({
  id: port.id,
  type: port.type,
  required: port.required === true,
})

const outputPortOf = (port: AgentMeta["outputs"][number]): Port => ({
  id: port.id,
  type: port.type,
  ...(port.when === undefined ? {} : { when: port.when }),
})

const agentResolution = (meta: AgentMeta | null): PortsResolution =>
  meta === null
    ? { known: true, ported: false, inputs: [], outputs: [] }
    : {
        known: true,
        ported: true,
        inputs: meta.inputs.map(inputPortOf),
        outputs: meta.outputs.map(outputPortOf),
        meta: { placeable: meta.placeable !== false, verdict: meta.verdict !== undefined },
      }

interface ScriptPortsShape {
  readonly inputs?: ReadonlyArray<{ readonly id: string; readonly type: Port["type"] }> | undefined
  readonly outputs?:
    | ReadonlyArray<{
        readonly id: string
        readonly type: Port["type"]
        readonly when?: string | undefined
      }>
    | undefined
}

const scriptPortsOf = (
  declared: ScriptPortsShape,
): { readonly inputs: ReadonlyArray<Port>; readonly outputs: ReadonlyArray<Port> } => ({
  inputs: (declared.inputs ?? []).map((port) => ({ id: port.id, type: port.type })),
  outputs: (declared.outputs ?? []).map((port) =>
    port.when === undefined
      ? { id: port.id, type: port.type }
      : { id: port.id, type: port.type, when: port.when },
  ),
})

const scriptResolution = (raw: unknown): PortsResolution => {
  const meta = normalizeScriptMeta(raw).meta

  if (meta === null) {
    return { known: true, ported: false, inputs: [], outputs: [] }
  }

  const declared = meta.ports === "config" ? meta.defaultPorts : meta
  const ports = scriptPortsOf(declared ?? {})
  // The domain seam types `meta` narrowly (`placeable`/`verdict`); the script
  // rules read their wider sidecar facts from the same value at runtime
  // (`scriptMetaOf` in packages/domain documents the seam).
  const facts = {
    placeable: meta.placeable !== false,
    verdict: meta.verdict !== undefined,
    params: meta.params,
    ports: meta.ports,
  }

  return {
    known: true,
    ported: true,
    inputs: ports.inputs,
    outputs: ports.outputs,
    meta: facts,
  }
}

interface MetaEntry {
  readonly key: string
  readonly raw: unknown
}

const readMetaDirectory = (
  dir: string,
): Effect.Effect<ReadonlyArray<MetaEntry>, UsageError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const names = yield* fs
      .readDirectory(dir)
      .pipe(
        Effect.mapError(() => new UsageError({ message: `cannot read metadata directory ${dir}` })),
      )

    const entries: MetaEntry[] = []

    for (const name of names.filter((entry) => entry.endsWith(META_SUFFIX)).toSorted()) {
      const text = yield* fs
        .readFileString(path.join(dir, name))
        .pipe(Effect.mapError(() => new UsageError({ message: `cannot read ${dir}/${name}` })))

      const raw = yield* parseWorkflowJson(`${dir}/${name}`, text)

      entries.push({ key: name.slice(0, -META_SUFFIX.length), raw })
    }

    return entries
  })

export interface GraphValidateOptions {
  readonly agents?: string | undefined
  readonly scripts?: string | undefined
  readonly allowUnplaceable: boolean
}

/** Resolve ports from the optional metadata directories. Keyed nodes whose key
 *  is not present stay unknown, so V4 reports them instead of passing silently. */
export const portsFromMetadata = (
  options: GraphValidateOptions,
  nodes: ReadonlyArray<GraphNode>,
): Effect.Effect<PortsFn, UsageError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const agents = new Map<string, PortsResolution>()
    const scripts = new Map<string, PortsResolution>()
    const nodesById = new Map(nodes.map((node) => [node.id, node] as const))

    if (options.agents !== undefined) {
      for (const entry of yield* readMetaDirectory(options.agents)) {
        agents.set(entry.key, agentResolution(normalizeAgentMeta(entry.raw).meta))
      }
    }

    if (options.scripts !== undefined) {
      for (const entry of yield* readMetaDirectory(options.scripts)) {
        scripts.set(entry.key, scriptResolution(entry.raw))
      }
    }

    const keyed = new Set<string>(KEYED_KINDS)

    return (nodeId: string): PortsResolution | null => {
      const node = nodesById.get(nodeId)

      if (node === undefined) {
        return null
      }

      if (!keyed.has(node.kind)) {
        return flowPorts(node)
      }

      if (typeof node.key !== "string") {
        return { known: false, ported: false, inputs: [], outputs: [] }
      }

      return node.kind === "agent"
        ? (agents.get(node.key) ?? { known: false, ported: false, inputs: [], outputs: [] })
        : (scripts.get(node.key) ?? { known: false, ported: false, inputs: [], outputs: [] })
    }
  })

/** Validate one template with the optional metadata resolvers. */
export const validateWorkflow = (
  template: GraphTemplate,
  options: GraphValidateOptions,
): Effect.Effect<ValidationResult, UsageError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const portsFn = yield* portsFromMetadata(options, template.nodes)

    return validateGraph(template, (nodeId) => portsFn(nodeId), {
      allowUnplaceable: options.allowUnplaceable,
    })
  })

const issueLine = (
  level: string,
  issue: { readonly code: string; readonly message: string },
): string => `  ${level.padEnd(7)} ${issue.code.padEnd(4)} ${issue.message}`

/** Human block: `<label>: 2 errors, 1 warning` then one line per issue. */
export const renderValidation = (label: string, result: ValidationResult): string => {
  if (result.ok) {
    return `${label}: ok`
  }

  const errors = result.errors.length
  const warnings = result.warnings.length

  const counts = `${errors} ${errors === 1 ? "error" : "errors"}, ${warnings} ${
    warnings === 1 ? "warning" : "warnings"
  }`

  return [
    `${label}: ${counts}`,
    ...result.errors.map((issue) => issueLine("error", issue)),
    ...result.warnings.map((issue) => issueLine("warning", issue)),
  ].join("\n")
}
