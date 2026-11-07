import { Schema } from "effect"
import { PortSchema } from "./graph.ts"

/** Agent metadata sidecar (metaVersion 2): typed ports, ask forms, fan-out. */
export const AgentMetaSchema = Schema.Struct({
  key: Schema.String,
  metaVersion: Schema.Literal(2),
  displayName: Schema.String,
  description: Schema.String,
  domain: Schema.String,
  order: Schema.optional(Schema.Finite),
  agentFile: Schema.String,
  runnerType: Schema.optional(Schema.String),
  inputs: Schema.Array(PortSchema),
  outputs: Schema.Array(PortSchema),
  fanOut: Schema.optional(Schema.Boolean),
  asksQuestions: Schema.optional(Schema.Boolean),
  placeable: Schema.optional(Schema.Boolean),
  progressStage: Schema.optional(Schema.String),
})

export type AgentMeta = Schema.Schema.Type<typeof AgentMetaSchema>
