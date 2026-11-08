import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import {
  DEFAULT_MAX_CYCLES,
  FLOW_KINDS,
  FLOW_LABEL,
  GraphTemplateSchema,
  KEYED_KINDS,
  LIMITS,
  MAX_PORTS_PER_SIDE,
  NODE_ID_RE,
  NODE_KINDS,
  PORT_ID_RE,
  PORT_TYPES,
  WIRE_ID_RE,
} from "../graph.ts"

const valid = {
  version: 2 as const,
  nodes: [
    { id: "n_task", kind: "task" as const, x: 0, y: 0 },
    { id: "n_end", kind: "end" as const, x: 10, y: 0 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "task" }, to: { node: "n_end", port: "result" } },
  ],
}

describe("GraphTemplateSchema", () => {
  it("decodes a v2 template", () => {
    const decoded = Schema.decodeSync(GraphTemplateSchema)(valid)
    expect(decoded.nodes).toHaveLength(2)
    expect(decoded.wires[0]?.id).toBe("w1")
  })

  it("decodes the sparse sessions map and keeps unknown setting keys", () => {
    const decoded = Schema.decodeSync(GraphTemplateSchema)({
      ...valid,
      sessions: { s_aaaaaaaa: { label: "Pair", futureSetting: { keep: 1 } } },
    })

    expect(decoded.sessions).toEqual({
      s_aaaaaaaa: { label: "Pair", futureSetting: { keep: 1 } },
    })
  })

  it("rejects a non-object sessions map", () => {
    expect(() =>
      Schema.decodeUnknownSync(GraphTemplateSchema)({ ...valid, sessions: ["nope"] }),
    ).toThrow()
  })

  it("rejects a v1 template", () => {
    expect(() => Schema.decodeUnknownSync(GraphTemplateSchema)({ ...valid, version: 1 })).toThrow()
  })

  it("rejects an unknown node kind", () => {
    const bad = { ...valid, nodes: [{ id: "n_x", kind: "loop", x: 0, y: 0 }] }
    expect(() => Schema.decodeUnknownSync(GraphTemplateSchema)(bad)).toThrow()
  })

  it("keeps the baseline id shapes", () => {
    expect(NODE_ID_RE.test("n_task1")).toBe(true)
    expect(NODE_ID_RE.test("task")).toBe(false)
    expect(NODE_ID_RE.test("n_task_1")).toBe(false)
    expect(WIRE_ID_RE.test("w1")).toBe(true)
    expect(WIRE_ID_RE.test("1")).toBe(false)
    expect(PORT_ID_RE.test("planMd")).toBe(true)
    expect(PORT_ID_RE.test("Plan")).toBe(false)
  })
})

describe("graph constants are the single source", () => {
  it("lists every v2 node kind and port type", () => {
    expect(NODE_KINDS).toHaveLength(7)
    expect(new Set(NODE_KINDS)).toEqual(
      new Set(["agent", "script", "task", "end", "and", "or", "combine"]),
    )
    expect(new Set(KEYED_KINDS)).toEqual(new Set(["agent", "script"]))
    expect(new Set(PORT_TYPES)).toEqual(new Set(["md", "json", "void", "any"]))
  })

  it("keeps the baseline limits as literals", () => {
    expect(LIMITS.maxNodes).toBe(80)
    expect(LIMITS.maxWires).toBe(200)
    expect(LIMITS.maxPortsPerSide).toBe(8)
    expect(MAX_PORTS_PER_SIDE).toBe(8)
    expect(LIMITS.minArity).toBe(2)
    expect(LIMITS.maxArity).toBe(8)
    expect(LIMITS.maxCycles).toBe(20)
    expect(LIMITS.maxNameLen).toBe(80)
    expect(DEFAULT_MAX_CYCLES).toBe(3)
  })

  it("lists the flow kinds and their labels", () => {
    expect(new Set(FLOW_KINDS)).toEqual(new Set(["task", "end", "and", "or", "combine"]))
    expect(FLOW_LABEL).toEqual({
      task: "Task",
      end: "End",
      and: "AND",
      or: "OR",
      combine: "Combine",
    })
  })

  it("is frozen, so a consumer cannot mutate the shared vocabulary", () => {
    expect(Object.isFrozen(NODE_KINDS)).toBe(true)
    expect(Object.isFrozen(KEYED_KINDS)).toBe(true)
    expect(Object.isFrozen(PORT_TYPES)).toBe(true)
    expect(Object.isFrozen(FLOW_KINDS)).toBe(true)
    expect(Object.isFrozen(FLOW_LABEL)).toBe(true)
    expect(Object.isFrozen(LIMITS)).toBe(true)
    expect(Reflect.set(NODE_KINDS, "0", "nope")).toBe(false)
    expect(Reflect.set(LIMITS, "maxNodes", 1)).toBe(false)
  })
})
