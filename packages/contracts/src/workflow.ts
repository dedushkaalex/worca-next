import { Schema } from "effect"
import { GraphTemplateSchema, type GraphTemplate } from "./graph.ts"

type Json = Schema.Schema.Type<typeof Schema.Json>

const decodeJson = Schema.decodeUnknownSync(Schema.Json)
const decodeTemplate = Schema.decodeUnknownSync(GraphTemplateSchema)
const encodeTemplate = Schema.encodeUnknownSync(GraphTemplateSchema)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** JSON-canonical value: object keys sorted in every object (the sparse
 *  `sessions` map included), `undefined` object properties dropped, array order
 *  preserved (`undefined` array spots read as JSON's own `null`). Node/wire
 *  arrays are the graph's identity and order, so they are never re-sorted. */
const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((entry) => (entry === undefined ? null : canonicalize(entry)))
  }

  if (!isObject(value)) {
    return value
  }

  const sorted: Record<string, unknown> = {}

  for (const key of Object.keys(value).toSorted()) {
    const entry = value[key]

    if (entry !== undefined) {
      sorted[key] = canonicalize(entry)
    }
  }

  return sorted
}

/** The template's canonical JSON form — the wire shape a save writes, with
 *  unknown config/session-setting keys kept (V17 warns, never strips). */
export const encodeWorkflowTemplate = (template: GraphTemplate): Json =>
  decodeJson(canonicalize(encodeTemplate(template)))

/** Deterministic typed template: the canonical JSON round-tripped through the
 *  contract, so `sessions` keys are sorted, `undefined` is gone and the
 *  node/wire order is untouched. Repeated calls are idempotent. A template the
 *  contract refuses (wrong version, malformed nodes/wires, non-object sessions)
 *  throws the Schema parse error — validation is the boundary's job. */
export const normalizeWorkflowTemplate = (template: unknown): GraphTemplate =>
  decodeTemplate(encodeWorkflowTemplate(decodeTemplate(template)))
