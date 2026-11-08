import { Schema } from "effect"
import { SessionSettingsSchema } from "./session.ts"

/** v2 workflow graph contracts. Mirrors the baseline wire format
 *  (template version 2, kinds, port types) so old graphs stay decodable. */

export const NODE_KINDS = Object.freeze([
  "agent",
  "script",
  "task",
  "end",
  "and",
  "or",
  "combine",
] as const)
export const KEYED_KINDS = Object.freeze(["agent", "script"] as const)
export const PORT_TYPES = Object.freeze(["md", "json", "void", "any"] as const)
export const FLOW_KINDS = Object.freeze(["task", "end", "and", "or", "combine"] as const)
export const FLOW_LABEL = Object.freeze({
  task: "Task",
  end: "End",
  and: "AND",
  or: "OR",
  combine: "Combine",
} as const)

export const NodeKindSchema = Schema.Literals(NODE_KINDS)
export const PortTypeSchema = Schema.Literals(PORT_TYPES)

export const OUTPUT_WHEN = ["always", "blocking", "clean"] as const

export const PortSchema = Schema.Struct({
  id: Schema.String,
  type: PortTypeSchema,
  required: Schema.optional(Schema.Boolean),
  loop: Schema.optional(Schema.Boolean),
  synthetic: Schema.optional(Schema.Boolean),
  expands: Schema.optional(Schema.Boolean),
  when: Schema.optional(Schema.String),
})

export const GraphNodeSchema = Schema.Struct({
  id: Schema.String,
  kind: NodeKindSchema,
  key: Schema.optional(Schema.String),
  x: Schema.Finite,
  y: Schema.Finite,
  config: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})

export const EndpointSchema = Schema.Struct({
  node: Schema.String,
  port: Schema.String,
})

export const GraphWireSchema = Schema.Struct({
  id: Schema.String,
  from: EndpointSchema,
  to: EndpointSchema,
  config: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})

export const GraphTemplateSchema = Schema.Struct({
  version: Schema.Literal(2),
  name: Schema.optional(Schema.String),
  nodes: Schema.Array(GraphNodeSchema),
  wires: Schema.Array(GraphWireSchema),
  /** The sparse per-session settings map (spec §4): absent means every session
   *  runs at its defaults; an entry is `template.sessions[sid]`. */
  sessions: Schema.optional(Schema.Record(Schema.String, SessionSettingsSchema)),
})

export type NodeKind = Schema.Schema.Type<typeof NodeKindSchema>
export type PortType = Schema.Schema.Type<typeof PortTypeSchema>
export type Port = Schema.Schema.Type<typeof PortSchema>
export type GraphNode = Schema.Schema.Type<typeof GraphNodeSchema>
export type GraphWire = Schema.Schema.Type<typeof GraphWireSchema>
export type GraphTemplate = Schema.Schema.Type<typeof GraphTemplateSchema>

/** The app-layer name for the v2 workflow contract; the graph module keeps the
 *  `Graph*` vocabulary the validator uses. */
export const WorkflowTemplateSchema = GraphTemplateSchema
export type WorkflowTemplate = GraphTemplate

export const NODE_ID_RE = /^n_[a-z0-9]{1,32}$/u
export const WIRE_ID_RE = /^w_?[a-z0-9]{1,32}$/u
export const PORT_ID_RE = /^[a-z][A-Za-z0-9]{0,31}$/u
/** Gate input ids (`in1`, `in2`, …). */
export const IN_PORT_RE = /^in\d+$/u
/** Reserved synthetic gate input; never declared in a template. */
export const AWAIT_PORT_ID = "await"
export const MAX_PORTS_PER_SIDE = 8
/** Baseline default loop budget (the `LIMITS.maxCycles` cap is a separate ceiling). */
export const DEFAULT_MAX_CYCLES = 3

export const LIMITS = Object.freeze({
  maxNodes: 80,
  maxWires: 200,
  maxPortsPerSide: MAX_PORTS_PER_SIDE,
  minArity: 2,
  maxArity: MAX_PORTS_PER_SIDE,
  maxCycles: 20,
  maxNameLen: 80,
})
